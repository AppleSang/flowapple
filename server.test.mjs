import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { totpAt, normalizeNowPlaying, handleRequest, requestCredentials, spotifyProxyUrl, lyricsUrl } from './server.js';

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

test('idle or paused playback is handled safely', () => {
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

test('API reads credentials from query params and never forwards them to Spotify', () => {
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account?sp_dc=a%2Bb&sp_key=c%26d'), { headers: {} }),
    { spDc: 'a+b' }
  );
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: { 'x-flowapple-sp-dc': 'H_DC', 'x-flowapple-sp-key': 'H_KEY' } }),
    { spDc: 'H_DC' }
  );
  assert.throws(() => requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: {} }), /Not authenticated/);
  assert.throws(() => requestCredentials(new URL('http://localhost/api/spotify/account?sp_key=ONLY_KEY'), { headers: {} }), /Not authenticated/);
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account?sp_dc=ONLY_DC'), { headers: {} }),
    { spDc: 'ONLY_DC' }
  );
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: { 'x-flowapple-sp-dc': 'H_DC' } }),
    { spDc: 'H_DC' }
  );
  assert.equal(
    spotifyProxyUrl(new URL('http://localhost/api/spotify/proxy/me/player?method=GET&market=US&sp_dc=secret&sp_key=secret')).href,
    'https://api.spotify.com/v1/me/player?market=US'
  );
});

test('access-token accepts a pre-parsed Vercel request body', async () => {
  const request = Readable.from([]);
  Object.assign(request, {
    method: 'POST',
    url: '/api/spotify/access-token',
    headers: { host: 'localhost' },
    body: { sp_dc: '' }
  });
  let status;
  let payload = '';
  const response = {
    headersSent: false,
    setHeader() {},
    writeHead(code) { status = code; },
    end(chunk) { if (chunk) payload += chunk; }
  };
  await handleRequest(request, response);
  assert.equal(status, 400);
  assert.deepEqual(JSON.parse(payload), { error: 'Enter your sp_dc cookie.' });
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
      const badTrack = await fetch(`${base}/api/spotify/${route}?sp_dc=fake&trackId=..%2Fbad`);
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

test('lyrics and canvas endpoints call Spotify web-player services', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, options });
    if (url.startsWith('https://open.spotify.com/api/server-time')) {
      return Response.json({ serverTime: Date.now() });
    }
    if (url.startsWith('https://open.spotify.com/api/token')) {
      assert.equal(options.headers.Cookie, 'sp_dc=MOCK_DC');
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
    const lyricsRes = await realFetch(`${base}/api/spotify/lyrics?sp_dc=MOCK_DC&trackId=4cOdK2wGLETKBW3PvgPWqT&image=${image}`);
    assert.equal(lyricsRes.status, 200);
    assert.deepEqual(await lyricsRes.json(), { lyrics: [{ startTimeMs: '1000', words: 'Hello' }, { startTimeMs: '2000', words: 'World' }] });
    const lyricCall = calls.find(call => call.url.includes('/color-lyrics/v2/'));
    assert.equal(
      lyricCall.url,
      'https://spclient.wg.spotify.com/color-lyrics/v2/track/4cOdK2wGLETKBW3PvgPWqT/image/https%3A%2F%2Fi.scdn.co%2Fimage%2Fcover?format=json&vocalRemoval=false'
    );
    const emptyRes = await realFetch(`${base}/api/spotify/lyrics?sp_dc=MOCK_DC&trackId=NOLYRICS`);
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(await emptyRes.json(), { lyrics: [] });
    const canvasRes = await realFetch(`${base}/api/spotify/canvas?sp_dc=MOCK_DC&trackId=4cOdK2wGLETKBW3PvgPWqT`);
    assert.equal(canvasRes.status, 200);
    assert.deepEqual(await canvasRes.json(), { url: 'https://canvaz.scdn.co/video.mp4', type: 'VIDEO' });
  } finally {
    globalThis.fetch = realFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
