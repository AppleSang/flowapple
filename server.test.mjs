import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { totpAt, normalizeNowPlaying, handleRequest, requestCredentials, spotifyProxyUrl } from './server.js';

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
        'Access-Control-Request-Headers': 'x-flowapple-sp-dc, x-flowapple-sp-key'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://applesang.github.io');
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Flowapple-Sp-Dc/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('API reads credentials from query params and never forwards them to Spotify', () => {
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account?sp_dc=a%2Bb&sp_key=c%26d'), { headers: {} }),
    { spDc: 'a+b', spKey: 'c&d' }
  );
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: { 'x-flowapple-sp-dc': 'H_DC', 'x-flowapple-sp-key': 'H_KEY' } }),
    { spDc: 'H_DC', spKey: 'H_KEY' }
  );
  assert.throws(() => requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: {} }), /Not authenticated/);
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account?sp_dc=ONLY_DC'), { headers: {} }),
    { spDc: 'ONLY_DC', spKey: '' }
  );
  assert.deepEqual(
    requestCredentials(new URL('http://localhost/api/spotify/account'), { headers: { 'x-flowapple-sp-dc': 'H_DC' } }),
    { spDc: 'H_DC', spKey: '' }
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
    body: { sp_dc: '', sp_key: '' }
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
