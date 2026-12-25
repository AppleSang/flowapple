import test from 'node:test';
import assert from 'node:assert/strict';
import { totpAt, normalizeNowPlaying } from './server.js';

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
