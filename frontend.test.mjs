import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: key => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    clear: () => map.clear()
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();
globalThis.location = { href: 'https://example.test/index.html', hostname: 'example.test', search: '', hash: '' };

const { SpotifyTokenManager } = await import('./spotify/tokenManager.js');
const { saveCredentials, loadCredentials } = await import('./spotify/storage.js');
const oauth = await import('./spotify/oauth.js');

test('token manager keeps concurrent cookie refreshes separate and single-flight', async () => {
  localStorage.clear();
  const manager = new SpotifyTokenManager();
  const calls = [];
  const resolvers = new Map();
  globalThis.fetch = async (url, options = {}) => {
    const spDc = JSON.parse(options.body).sp_dc;
    calls.push(spDc);
    await new Promise(resolve => resolvers.set(spDc, resolve));
    return json(200, { access_token: `token:${spDc}`, expires_in: 3600 });
  };

  const cookieA = 'A'.repeat(24);
  const cookieB = 'B'.repeat(24);
  const first = manager.refresh({ sp_dc: cookieA });
  const duplicate = manager.refresh({ sp_dc: cookieA });
  const second = manager.refresh({ sp_dc: cookieB });
  await flush();
  assert.deepEqual(calls, [cookieA, cookieB]);

  resolvers.get(cookieB)();
  await flush();
  resolvers.get(cookieA)();
  await flush();
  assert.equal((await first).accessToken, `token:${cookieA}`);
  assert.equal((await duplicate).accessToken, `token:${cookieA}`);
  assert.equal((await second).accessToken, `token:${cookieB}`);
});

test('login verifies before saving and failed refresh leaves active state alone', async () => {
  localStorage.clear();
  const manager = new SpotifyTokenManager();
  const cookie = 'C'.repeat(24);
  globalThis.fetch = async () => json(200, { access_token: 'TOKEN', expires_in: 3600 });

  await assert.rejects(
    manager.login({ sp_dc: cookie }, { verify: async () => { throw new Error('profile invalid'); } }),
    /profile invalid/
  );
  assert.equal(manager.credentials, null);
  assert.equal(loadCredentials(), null);

  const verified = await manager.login({ sp_dc: cookie }, { verify: async () => ({ id: 'user-1' }) });
  assert.deepEqual(verified, { id: 'user-1' });
  assert.equal(loadCredentials().sp_dc, cookie);
  assert.equal(await manager.getAccessToken(), 'TOKEN');

  globalThis.fetch = async () => json(401, { error: 'expired' });
  await assert.rejects(manager.getAccessToken({ forceRefresh: true }), /expired/);
  assert.equal(manager.credentials.sp_dc, cookie);
  assert.equal(await manager.getAccessToken(), 'TOKEN');
});

test('OAuth uses PKCE without a client secret and keeps tokens out of URLs', async () => {
  localStorage.clear();
  sessionStorage.clear();
  saveCredentials({ sp_dc: 'old-cookie-placeholder' });
  location.href = 'https://example.test/index.html';
  const pending = await oauth.createOAuthPending('client-123');
  assert.equal(pending.redirectUri, 'https://example.test/callback.html');
  assert.ok(pending.verifier.length >= 43);
  assert.doesNotMatch(pending.challenge, /[+/=]/);
  oauth.saveOAuthPending(pending);
  assert.deepEqual(oauth.loadOAuthPending(), pending);

  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    return json(200, { access_token: 'ACCESS', refresh_token: 'REFRESH', expires_in: 3600 });
  };
  await oauth.exchangeOAuthCode({
    code: 'CODE',
    verifier: pending.verifier,
    clientId: pending.clientId,
    redirectUri: pending.redirectUri
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.headers.Authorization, undefined);
  const body = new URLSearchParams(requests[0].options.body);
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('client_id'), 'client-123');
  assert.equal(body.get('code_verifier'), pending.verifier);
  assert.equal(body.has('client_secret'), false);
  assert.equal(loadCredentials(), null);
  assert.deepEqual(oauth.loadOAuthSession(), { clientId: 'client-123', refreshToken: 'REFRESH' });
  assert.equal(await oauth.getOAuthAccessToken(), 'ACCESS');
  assert.equal(requests.length, 1);
});

test('OAuth fetch refreshes on 401 and clears a revoked session', async () => {
  localStorage.clear();
  oauth.saveOAuthSession({ clientId: 'client-123', refreshToken: 'REFRESH' });
  const tokenBodies = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('accounts.spotify.com')) {
      tokenBodies.push(new URLSearchParams(options.body));
      return json(200, tokenBodies.length === 1
        ? { access_token: 'ACCESS', expires_in: 3600 }
        : { access_token: 'NEW', refresh_token: 'REFRESH-2', expires_in: 3600 });
    }
    if (options.headers.Authorization === 'Bearer ACCESS') return json(401, { error: 'expired' });
    assert.equal(options.headers.Authorization, 'Bearer NEW');
    return json(200, { ok: true });
  };
  assert.equal(await oauth.getOAuthAccessToken(), 'ACCESS');
  const response = await oauth.oauthFetch('https://api.spotify.com/v1/me/player/currently-playing');
  assert.equal(response.status, 200);
  assert.equal(tokenBodies.length, 2);
  assert.equal(tokenBodies[1].get('grant_type'), 'refresh_token');
  assert.equal(tokenBodies[1].get('refresh_token'), 'REFRESH');
  assert.equal(tokenBodies[1].get('client_id'), 'client-123');
  assert.equal(oauth.loadOAuthSession().refreshToken, 'REFRESH-2');

  globalThis.fetch = async () => json(401, { error: 'revoked' });
  await assert.rejects(oauth.getOAuthAccessToken({ forceRefresh: true }), error => error.status === 401);
  assert.equal(oauth.loadOAuthSession(), null);
});

function makePlayerEnv(search) {
  const elements = new Map();
  function makeClassList() {
    const values = new Set();
    return {
      values,
      add(name) { values.add(name); },
      remove(name) { values.delete(name); },
      toggle(name, force) {
        if (force === undefined) force = !values.has(name);
        if (force) values.add(name); else values.delete(name);
        return force;
      },
      contains(name) { return values.has(name); }
    };
  }
  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        style: {},
        classList: makeClassList(),
        src: '',
        innerText: '',
        textContent: '',
        innerHTML: '',
        hidden: false,
        offsetWidth: 500,
        offsetHeight: 156,
        scrollWidth: 50,
        pause() {},
        play() { return Promise.resolve(); }
      });
    }
    return elements.get(id);
  }
  const documentElement = {
    style: { props: {}, setProperty(key, value) { this.props[key] = value; } },
    classList: makeClassList()
  };
  const document = {
    getElementById: element,
    documentElement,
    title: '',
    querySelector: () => null,
    createElement: () => ({
      getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([255, 0, 0, 255]) }) }),
      style: {}
    })
  };
  const timers = new Map();
  const frames = new Map();
  let nextId = 1;
  let now = 0;
  const window = {
    location: { search, hash: '' },
    innerWidth: 800,
    innerHeight: 600,
    addEventListener() {},
    visualViewport: { addEventListener() {} }
  };
  const context = {
    console,
    URLSearchParams,
    btoa,
    performance: { now: () => now },
    document,
    window,
    location: window.location,
    Image: class { set src(value) { this._src = value; } },
    fetch: async () => { throw new Error('Unexpected fetch in preview mode'); },
    requestAnimationFrame(fn) { const id = nextId++; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(fn, ms, ...args) { const id = nextId++; timers.set(id, { fn, ms, args }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { return nextId++; },
    clearInterval() {}
  };
  context.globalThis = context;
  const html = fs.readFileSync(new URL('./player.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.createContext(context);
  vm.runInContext(script, context, { filename: 'player-inline.js' });
  const run = async code => {
    await vm.runInContext(code, context);
    for (let i = 0; i < 8; i++) await flush();
  };
  return { context, elements, documentElement, timers, frames, window, run, advance: ms => { now += ms; }, runFrames() {
    const pending = [...frames.values()];
    frames.clear();
    for (const fn of pending) fn(now);
  } };
}

const makeTrack = (id, progressMs, playing, image = 'https://i.scdn.co/image/a') => ({
  is_playing: playing,
  progress_ms: progressMs,
  item: {
    id,
    uri: `spotify:track:${id}`,
    name: `Song ${id}`,
    duration_ms: 100000,
    album: { images: [{ url: image }] },
    artists: [{ name: 'Artist' }]
  }
});

test('player updates album art only when the image changes and stops the wave when paused', async () => {
  const env = makePlayerEnv('?amuse=1&preview=1&hop=0');
  await flush();
  const { context, documentElement, elements, frames } = env;
  const art = elements.get('albumArt');
  let artWrites = 0;
  let artSrc = art.src;
  Object.defineProperty(art, 'src', { get: () => artSrc, set: value => { artSrc = value; artWrites++; } });

  await env.run(`UpdatePlayer(${JSON.stringify(makeTrack('t1', 1000, true))})`);
  artWrites = 0;
  assert.equal(documentElement.classList.contains('is-paused'), false);
  assert.ok(frames.size > 0);
  await env.run(`UpdatePlayer(${JSON.stringify(makeTrack('t1', 2000, true))})`);
  await env.run(`UpdatePlayer(${JSON.stringify(makeTrack('t1', 3000, true))})`);
  assert.equal(artWrites, 0);

  await env.run(`UpdatePlayer(${JSON.stringify(makeTrack('t1', 3000, false))})`);
  assert.equal(documentElement.classList.contains('is-paused'), true);
  assert.equal(frames.size, 0);

  await env.run(`UpdatePlayer(${JSON.stringify(makeTrack('t1', 3200, true))})`);
  assert.equal(documentElement.classList.contains('is-paused'), false);
  assert.ok(frames.size > 0);

  await env.run(`UpdatePlayer(${JSON.stringify(makeTrack('t2', 1000, true, 'https://i.scdn.co/image/b'))})`);
  assert.equal(artWrites, 1);
  await env.run(`UpdatePlayer(${JSON.stringify({ is_ad: true, currently_playing_type: 'ad', item: null, progress_ms: 0, is_playing: true })})`);
  assert.equal(elements.get('songLabel').innerText, 'Advertisement');
  assert.equal(documentElement.classList.contains('is-paused'), true);
  assert.ok(context);
});

test('player disables lyrics with lyric=0 and stops polling after reauth', async () => {
  const plain = makePlayerEnv('?lyric=0&preview=1');
  await flush();
  assert.equal(plain.elements.get('lyric').style.visibility, 'hidden');
  assert.equal(plain.elements.get('lyric').style.height, '0');
  assert.equal(plain.elements.get('lyric').textContent, '');

  const amuse = makePlayerEnv('?amuse=1&lyric=0&preview=1');
  await flush();
  assert.equal(amuse.elements.get('amuseTimes').hidden, false);
  assert.equal(amuse.elements.get('lyric').hidden, true);

  const reauth = makePlayerEnv('?amuse=1&preview=1');
  await flush();
  await reauth.run(`GetCurrentlyPlayingWithCookies({ getCurrentlyPlaying: async () => { const e = new Error('stale'); e.status = 401; throw e; } })`);
  assert.equal(reauth.elements.get('songLabel').innerText, 'You Need Re Auth Spotify');
  assert.equal(reauth.elements.get('artistLabel').innerText, 'Re-auth with a fresh sp_dc cookie');
  assert.equal(reauth.documentElement.classList.contains('is-paused'), true);
  assert.equal(reauth.timers.size, 0);

  const noteOnly = makePlayerEnv('?amuse=1&preview=1');
  await flush();
  assert.equal(vm.runInContext("hasDisplayLyric(' \\u266a ') === false && hasDisplayLyric('Hello') === true", noteOnly.context), true);
});

test('pages avoid hard-coded author callbacks and secret URL parameters; designer keeps hash cookie', () => {
  const index = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const callback = fs.readFileSync(new URL('./callback.html', import.meta.url), 'utf8');
  const design = fs.readFileSync(new URL('./player-design.html', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /applesang\.github\.io\/flowapple\/callback/);
  assert.doesNotMatch(index, /clientSecret/);
  assert.doesNotMatch(callback, /applesang\.github\.io\/flowapple/);
  assert.doesNotMatch(callback, /clientSecret/);
  assert.match(index, /code_challenge_method: 'S256'/);
  assert.match(design, /new URLSearchParams\(window\.location\.hash\.replace\(\/\^#\/, ''\)\)\.get\('sp_dc'\)/);
  assert.match(design, /params\.set\('sp_dc', spDc\)/);
});

test('amuse progress and wave ease for 200ms when seeking or stopping', () => {
  const player = fs.readFileSync(new URL('./player.html', import.meta.url), 'utf8');
  const rule = selector => {
    const start = player.indexOf(`${selector} {`);
    assert.notEqual(start, -1, `missing CSS rule: ${selector}`);
    return player.slice(start, player.indexOf('}', start));
  };
  assert.match(rule('.amuse-mode #progressBar'), /transition:\s*width\s+200ms\b/);
  assert.match(rule('.amuse-mode .amuse-wave span'), /transition:\s*transform\s+200ms\b/);
  assert.match(rule('.amuse-mode.is-paused .amuse-wave span'), /animation:\s*none/);
  assert.match(rule('.amuse-mode.is-paused .amuse-wave span'), /transform:\s*scaleY\(0\.3\)/);
});
