import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { totpAt, normalizeNowPlaying, handleRequest, requestCredentials, lyricsUrl } from './server.js';

const MOCK_DC = 'MOCK_DC_0123456789abcdef';
const FAIL_DC = 'FAIL_DC_0123456789abcdef';

test('Spotify web-player TOTP v61 matches the known test vector', () => {
  assert.equal(totpAt(1777993436 * 1000), '031750');
});

test('connect cluster becomes the player-compatible now-playing shape', () => {
  const cluster = {
    cluster: {
      active_device_id: 'phone',
      server_timestamp_ms: '2500',
      devices: { phone: { name: 'My Phone' } },
      player_state: {
        track: {
          uri: 'spotify:track:abc123',
          metadata: {
            title: 'Test Song',
            'artist_name': 'Main Artist',
            'artist_name:1': 'Guest Artist',
            album_title: 'Test Album',
            image_large_url: 'spotify:image:cover123',
            duration: '200000'
          }
        },
        is_playing: true,
        is_paused: false,
        position_as_of_timestamp: '1000',
        timestamp: '1000',
        duration: '200000'
      }
    }
  };
  const playing = normalizeNowPlaying(cluster, 4000);
  assert.equal(playing.is_playing, true);
  assert.equal(playing.progress_ms, 4000);
  assert.equal(playing.device.name, 'My Phone');
  assert.deepEqual(playing.item.artists.map(artist => artist.name), ['Main Artist', 'Guest Artist']);
  assert.equal(playing.item.album.images[0].url, 'https://i.scdn.co/image/cover123');
});

test('idle, paused and advertisement playback are handled safely', () => {
  assert.equal(normalizeNowPlaying({ cluster: { player_state: {} } }), null);
  const paused = normalizeNowPlaying({
    player_state: {
      track: { uri: 'spotify:track:x', metadata: { duration: '100000' } },
      is_playing: false,
      is_paused: true,
      position_as_of_timestamp: '5000',
      timestamp: '1000'
    }
  }, 9000);
  assert.equal(paused.is_playing, false);
  assert.equal(paused.progress_ms, 5000);

  const ad = normalizeNowPlaying({
    cluster: {
      player_state: {
        track: { uri: 'spotify:ad:xyz', metadata: {} },
        is_playing: true,
        is_paused: false,
        timestamp: '1000'
      }
    }
  }, 3000);
  assert.equal(ad.is_ad, true);
  assert.equal(ad.currently_playing_type, 'ad');
  assert.equal(ad.is_playing, true);
  assert.equal(ad.item, null);

  const flagged = normalizeNowPlaying({
    player_state: {
      track: { uri: 'spotify:track:x', metadata: { is_advertisement: 'true', duration: '30000' } },
      is_playing: true,
      is_paused: false
    }
  }, 3000);
  assert.equal(flagged.is_ad, true);
  assert.equal(flagged.item, null);
});

test('stateless API requires credentials in URL or headers and allows them via CORS', async () => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauthorized = await fetch(`${base}/api/spotify/account`);
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(await unauthorized.json(), { error: 'Not authenticated. Log in first.' });

    const preflight = await fetch(`${base}/api/spotify/account`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://applesang.github.io',
        'Access-Control-Request-Headers': 'x-flowapple-sp-dc'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://applesang.github.io');
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Flowapple-Sp-Dc/);
    assert.doesNotMatch(preflight.headers.get('access-control-allow-headers'), /Sp-Key/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('API reads valid credentials from query params or headers and never forwards them to Spotify', () => {
  const queryDc = 'QUERY_DC_0123456789+plus';
  assert.deepEqual(
    requestCredentials(new URL(`http://localhost/api/spotify/account?sp_dc=${encodeURIComponent(queryDc)}&sp_key=c%26d`), { headers: {} }),
    { spDc: queryDc }
  );
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: { 'x-flowapple-sp-dc': MOCK_DC, 'x-flowapple-sp-key': 'H_KEY' } }),
    { spDc: MOCK_DC }
  );
  assert.throws(() => requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: {} }), /Not authenticated/);
  assert.throws(() => requestCredentials(new URL('http://localhost/api/spotify/account?sp_key=ONLY_KEY'), { headers: {} }), /Not authenticated/);
  assert.throws(() => requestCredentials(new URL('http://localhost/api/spotify/account?sp_dc=ONLY_DC'), { headers: {} }), /Enter a valid sp_dc cookie/);
  assert.throws(() => requestCredentials(new URL(`http://localhost/api/spotify/account?sp_dc=${encodeURIComponent('bad cookie value 0123456789')}`), { headers: {} }), /Enter a valid sp_dc cookie/);
  assert.deepEqual(
    requestCredentials(new URL(`http://localhost/api/spotify/account?sp_dc=${MOCK_DC}`), { headers: {} }),
    { spDc: MOCK_DC }
  );
});

function mockAccessTokenRequest(body) {
  const request = Readable.from([]);
  Object.assign(request, {
    method: 'POST',
    url: '/api/spotify/access-token',
    headers: { host: 'localhost' },
    body
  });
  let status;
  let payload = '';
  const response = {
    headersSent: false,
    setHeader() {},
    writeHead(code) { status = code; },
    end(chunk) { if (chunk) payload += chunk; }
  };
  return { request, response, result: () => ({ status, body: JSON.parse(payload) }) };
}

test('access-token accepts a pre-parsed Vercel request body and rejects invalid cookies', async () => {
  for (const [body, error] of [
    [{ sp_dc: '' }, 'Enter your sp_dc cookie.'],
    [{ sp_dc: 'short' }, 'Enter a valid sp_dc cookie.']
  ]) {
    const { request, response, result } = mockAccessTokenRequest(body);
    await handleRequest(request, response);
    assert.deepEqual(result(), { status: 400, body: { error } });
  }
});

test('failed cookie checks are not kept in the session cache', async () => {
  const realFetch = globalThis.fetch;
  let tokenCalls = 0;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.startsWith('https://open.spotify.com/api/server-time')) return Response.json({ serverTime: Date.now() });
    if (url.startsWith('https://open.spotify.com/api/token')) {
      tokenCalls++;
      return Response.json({ error: 'invalid' }, { status: 401 });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  try {
    for (let i = 0; i < 2; i++) {
      const { request, response, result } = mockAccessTokenRequest({ sp_dc: FAIL_DC });
      await handleRequest(request, response);
      assert.deepEqual(result(), { status: 401, body: { error: 'Spotify rejected these cookies. Copy a fresh sp_dc from open.spotify.com.' } });
    }
    assert.equal(tokenCalls, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('lyrics and canvas routes validate input', async () => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const route of ['lyrics', 'canvas']) {
      const noAuth = await fetch(`${base}/api/spotify/${route}?trackId=abc`);
      assert.equal(noAuth.status, 401);
      assert.deepEqual(await noAuth.json(), { error: 'Not authenticated. Log in first.' });
      const badCookie = await fetch(`${base}/api/spotify/${route}?sp_dc=fake&trackId=abc`);
      assert.equal(badCookie.status, 400);
      assert.deepEqual(await badCookie.json(), { error: 'Enter a valid sp_dc cookie.' });
      const badTrack = await fetch(`${base}/api/spotify/${route}?sp_dc=${MOCK_DC}&trackId=..%2Fbad`);
      assert.equal(badTrack.status, 400);
      assert.deepEqual(await badTrack.json(), { error: 'Enter a valid Spotify trackId.' });
    }
    assert.equal(lyricsUrl('abc'), 'https://spclient.wg.spotify.com/color-lyrics/v2/track/abc?format=json&vocalRemoval=false');
    assert.equal(
      lyricsUrl('abc', 'https://i.scdn.co/image/a b'),
      'https://spclient.wg.spotify.com/color-lyrics/v2/track/abc/image/https%3A%2F%2Fi.scdn.co%2Fimage%2Fa%20b?format=json&vocalRemoval=false'
    );
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('local static server only exposes public pages and assets', async () => {
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.equal((await fetch(`${base}/callback`)).status, 200);
    assert.equal((await fetch(`${base}/player`)).status, 200);
    assert.equal((await fetch(`${base}/spotify/tokenManager.js`)).status, 200);
    assert.equal((await fetch(`${base}/server.js`)).status, 404);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
    assert.equal((await fetch(`${base}/.git/config`)).status, 404);
    assert.equal((await fetch(`${base}/README.md`)).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('lyrics and canvas endpoints call Spotify web-player services and reuse the cached session', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  let tokenCalls = 0;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, options });
    if (url.startsWith('https://open.spotify.com/api/server-time')) {
      return Response.json({ serverTime: Date.now() });
    }
    if (url.startsWith('https://open.spotify.com/api/token')) {
      tokenCalls++;
      assert.equal(options.headers.Cookie, `sp_dc=${MOCK_DC}`);
      return Response.json({ accessToken: 'ACCESS', clientId: 'CLIENT', accessTokenExpirationTimestampMs: Date.now() + 3600_000 });
    }
    if (url === 'https://clienttoken.spotify.com/v1/clienttoken') {
      return Response.json({ granted_token: { token: 'CLIENT_TOKEN', expires_after_seconds: 3600 } });
    }
    if (url.startsWith('https://spclient.wg.spotify.com/color-lyrics/v2/')) {
      assert.equal(options.headers.Authorization, 'Bearer ACCESS');
      assert.equal(options.headers['client-token'], 'CLIENT_TOKEN');
      assert.equal(options.headers['app-platform'], 'WebPlayer');
      if (url.includes('NOLYRICS')) return new Response('', { status: 404 });
      return Response.json({ lyrics: { lines: [{ startTimeMs: '1000', words: 'Hello' }, { startTimeMs: '2000', words: 'World' }] } });
    }
    if (url === 'https://api-partner.spotify.com/pathfinder/v2/query') {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'Bearer ACCESS');
      const body = JSON.parse(options.body);
      assert.deepEqual(body.variables, { trackUri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT' });
      assert.equal(body.operationName, 'canvas');
      assert.equal(body.extensions.persistedQuery.sha256Hash, '575138ab27cd5c1b3e54da54d0a7cc8d85485402de26340c2145f0f6bb5e7a9f');
      return Response.json({ data: { trackUnion: { canvas: { uri: 'spotify:canvas:1', type: 'VIDEO', fileId: 'file', url: 'https://canvaz.scdn.co/video.mp4' } } } });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const server = http.createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const image = encodeURIComponent('https://i.scdn.co/image/cover');
    const lyricsRes = await realFetch(`${base}/api/spotify/lyrics?sp_dc=${MOCK_DC}&trackId=4cOdK2wGLETKBW3PvgPWqT&image=${image}`);
    assert.equal(lyricsRes.status, 200);
    assert.deepEqual(await lyricsRes.json(), { lyrics: [{ startTimeMs: '1000', words: 'Hello' }, { startTimeMs: '2000', words: 'World' }] });
    const lyricCall = calls.find(call => call.url.includes('/color-lyrics/v2/'));
    assert.equal(
      lyricCall.url,
      'https://spclient.wg.spotify.com/color-lyrics/v2/track/4cOdK2wGLETKBW3PvgPWqT/image/https%3A%2F%2Fi.scdn.co%2Fimage%2Fcover?format=json&vocalRemoval=false'
    );
    const emptyRes = await realFetch(`${base}/api/spotify/lyrics?sp_dc=${MOCK_DC}&trackId=NOLYRICS`);
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(await emptyRes.json(), { lyrics: [] });
    const canvasRes = await realFetch(`${base}/api/spotify/canvas?sp_dc=${MOCK_DC}&trackId=4cOdK2wGLETKBW3PvgPWqT`);
    assert.equal(canvasRes.status, 200);
    assert.deepEqual(await canvasRes.json(), { url: 'https://canvaz.scdn.co/video.mp4', type: 'VIDEO' });
    assert.equal(tokenCalls, 1);
  } finally {
    globalThis.fetch = realFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
