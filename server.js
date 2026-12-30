/**
 * FlowApple's local/self-hosted server. It exchanges Spotify Web session
 * cookies server-side because browsers cannot set the Cookie header for Spotify.
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash, createHmac, randomBytes } from 'node:crypto';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 4173);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.mp4': 'video/mp4' };
const tokenCache = new Map();
const MAX_TOKEN_SESSIONS = 500;
const CONNECT_CACHE_MS = 1500;
const SP_DC_PATTERN = /^[A-Za-z0-9._~+/=%:-]{20,4096}$/;
const PUBLIC_FILE = /^(?:[A-Za-z0-9-]+\.html|spotify\/[A-Za-z]+\.js|texturepack\/[A-Za-z0-9._-]+\.(?:png|mp4))$/;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const WEB_CLIENT_VERSION = '1.3.8.509.g26b6eac7300d';
const STALE_COOKIES_MESSAGE = 'Spotify rejected these cookies. Copy a fresh sp_dc from open.spotify.com.';
const PATHFINDER_URL = 'https://api-partner.spotify.com/pathfinder/v2/query';
const LYRICS_BASE = 'https://spclient.wg.spotify.com/color-lyrics/v2';
const CANVAS_HASH = '575138ab27cd5c1b3e54da54d0a7cc8d85485402de26340c2145f0f6bb5e7a9f';
const PROFILE_HASH = '08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0';
const ACCOUNT_HASH = '01805c22bd969e0b50158df8de742772f9f6b8c8dc8fd3ba874431f153acec0c';

const TOTP_VERSION = 61;
// Spotify's web player obfuscates its TOTP secret by XORing each byte with (i % 33) + 9.
const TOTP_KEY = Buffer.from([...',7/*F("rLJ2oxaKL^f+E1xvP@N'].map((char, i) => char.charCodeAt(0) ^ ((i % 33) + 9)).join(''), 'utf8');
// GitHub Pages can call the local server for cookie login; arbitrary sites cannot.
const ALLOWED_ORIGIN = /^(https:\/\/applesang\.github\.io|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

function applyCors(request, response) {
  const origin = request.headers.origin;
  if (!origin || !ALLOWED_ORIGIN.test(origin)) return;
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Flowapple-Sp-Dc');
  response.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

function httpError(status, message, retryAfter) {
  const error = new Error(message);
  error.status = status;
  if (retryAfter) error.retryAfter = retryAfter;
  return error;
}

export function totpAt(epochMs) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(epochMs / 1000 / 30)));
  const hash = createHmac('sha1', TOTP_KEY).update(counter).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary = hash.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

async function readBody(request) {
  // Vercel's Node runtime may pre-parse JSON bodies and consume the stream.
  if (request.body !== undefined) {
    if (request.body === null || request.body === '') return {};
    return typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
  }
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10_000) throw new Error('Request is too large.');
  }
  return JSON.parse(body);
}

async function getServerTimeMs() {
  try {
    const response = await fetch('https://open.spotify.com/api/server-time', {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return Date.now();
    const body = await response.json();
    const raw = Number(body?.serverTime);
    if (!Number.isFinite(raw) || raw <= 0) return Date.now();
    return raw > 1e12 ? Math.round(raw) : Math.round(raw * 1000);
  } catch {
    return Date.now();
  }
}

async function requestWebToken(spDc) {
  const serverNow = await getServerTimeMs();
  const now = Date.now();
  const params = new URLSearchParams({
    reason: 'init',
    productType: 'web_player',
    totp: totpAt(now),
    totpServer: totpAt(serverNow),
    totpVer: String(TOTP_VERSION)
  });
  let response;
  try {
    response = await fetch(`https://open.spotify.com/api/token?${params}`, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        Referer: 'https://open.spotify.com/',
        'App-Platform': 'WebPlayer',
        Cookie: `sp_dc=${spDc}`
      },
      signal: AbortSignal.timeout(12_000)
    });
  } catch {
    throw httpError(502, 'Could not reach Spotify to verify these cookies.');
  }
  const body = await response.json().catch(() => ({}));
  if (response.status === 429) {
    throw httpError(429, 'Spotify is rate limiting token requests. Try again shortly.', Number(response.headers.get('retry-after')) || 30);
  }
  if (!response.ok || !body.accessToken) {
    if (response.status === 401 || response.status === 403) throw httpError(401, STALE_COOKIES_MESSAGE);
    throw httpError(502, `Spotify token request failed (${response.status}).`);
  }
  if (body.isAnonymous) throw httpError(401, STALE_COOKIES_MESSAGE);
  return {
    accessToken: body.accessToken,
    clientId: body.clientId || '',
    expiresAt: Number(body.accessTokenExpirationTimestampMs) || Date.now() + 55 * 60 * 1000
  };
}

function sessionKey(spDc) {
  return createHash('sha256').update(spDc).digest('hex');
}

function validateSpDc(value) {
  const spDc = String(value || '').trim();
  if (!spDc) throw httpError(400, 'Enter your sp_dc cookie.');
  if (!SP_DC_PATTERN.test(spDc)) throw httpError(400, 'Enter a valid sp_dc cookie.');
  return spDc;
}

function storeSession(session) {
  tokenCache.delete(session.key);
  tokenCache.set(session.key, session);
  while (tokenCache.size > MAX_TOKEN_SESSIONS) tokenCache.delete(tokenCache.keys().next().value);
}

async function getSession(spDc, force = false) {
  const key = sessionKey(spDc);
  let session = tokenCache.get(key);
  if (session) {
    storeSession(session);
    if (!force && session.accessToken && session.expiresAt > Date.now() + 120_000) return session;
  } else {
    session = { key, spDc, deviceId: randomBytes(16).toString('hex'), accessToken: null, clientId: '', expiresAt: 0, clientToken: null, clientTokenExpiresAt: 0, connectCluster: null, connectClusterAt: 0 };
    storeSession(session);
  }
  if (!session.refreshing) {
    session.refreshing = requestWebToken(spDc)
      .then(fresh => { Object.assign(session, fresh); storeSession(session); return session; })
      .catch(error => { if (tokenCache.get(key) === session) tokenCache.delete(key); throw error; })
      .finally(() => { session.refreshing = null; });
  }
  return session.refreshing;
}

async function getClientToken(session) {
  if (session.clientToken && session.clientTokenExpiresAt > Date.now() + 60_000) return session.clientToken;
  if (!session.clientRefreshing) {
    session.clientRefreshing = (async () => {
      let response;
      try {
        response = await fetch('https://clienttoken.spotify.com/v1/clienttoken', {
          method: 'POST',
          headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            client_data: {
              client_version: WEB_CLIENT_VERSION,
              client_id: session.clientId,
              js_sdk_data: {
                device_brand: 'unknown',
                device_model: 'unknown',
                os: 'windows',
                os_version: 'NT 10.0',
                container_version: 'unknown',
                device_id: session.deviceId,
                device_type: 'computer',
                platform_identifier: 'web_player'
              }
            }
          }),
          signal: AbortSignal.timeout(10_000)
        });
      } catch {
        throw httpError(502, 'Could not reach the Spotify client-token service.');
      }
      const body = await readSpotifyJson(response, 'client token');
      const token = body?.granted_token?.token;
      if (!token) throw httpError(502, 'Spotify did not grant a client token.');
      session.clientToken = token;
      session.clientTokenExpiresAt = Date.now() + (Number(body.granted_token.expires_after_seconds) || 14 * 24 * 60 * 60) * 1000;
      return token;
    })().finally(() => { session.clientRefreshing = null; });
  }
  return session.clientRefreshing;
}

async function readSpotifyJson(response, label) {
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
  if (!response.ok) {
    if (response.status === 429) {
      throw httpError(429, 'Spotify is rate limiting requests. Try again shortly.', Number(response.headers.get('retry-after')) || 30);
    }
    if (response.status === 401 || response.status === 403) throw httpError(401, STALE_COOKIES_MESSAGE);
    const detail = body?.error?.message || (typeof body?.error === 'string' ? body.error : '');
    throw httpError(502, `Spotify ${label} failed (${response.status})${detail ? `: ${detail}` : '.'}`);
  }
  return body;
}

async function internalFetch(session, url, options = {}, retried = false) {
  const current = await getSession(session.spDc, retried);
  const clientToken = await getClientToken(current);
  const headers = {
    Accept: 'application/json',
    Origin: 'https://open.spotify.com',
    Referer: 'https://open.spotify.com/',
    'User-Agent': USER_AGENT,
    'app-platform': 'WebPlayer',
    ...options.headers,
    Authorization: `Bearer ${current.accessToken}`,
    'client-token': clientToken
  };
  let response;
  try {
    response = await fetch(url, { ...options, headers, signal: options.signal || AbortSignal.timeout(12_000) });
  } catch {
    throw httpError(502, 'Network error while contacting Spotify.');
  }
  if (response.status === 401 && !retried) {
    await response.arrayBuffer().catch(() => {});
    return internalFetch(session, url, options, true);
  }
  if (response.status === 401 || response.status === 403) {
    const cached = tokenCache.get(sessionKey(session.spDc));
    if (cached?.accessToken === current.accessToken) tokenCache.delete(cached.key);
  }
  return response;
}

async function pathfinder(session, operationName, sha256Hash, variables = {}) {
  const response = await internalFetch(session, PATHFINDER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=UTF-8' },
    body: JSON.stringify({ variables, operationName, extensions: { persistedQuery: { version: 1, sha256Hash } } })
  });
  return readSpotifyJson(response, operationName);
}

export function lyricsUrl(trackId, image = '') {
  const path = `/track/${encodeURIComponent(trackId)}${image ? `/image/${encodeURIComponent(image)}` : ''}`;
  return `${LYRICS_BASE}${path}?${new URLSearchParams({ format: 'json', vocalRemoval: 'false' })}`;
}

async function fetchLyrics(session, trackId, image = '') {
  const response = await internalFetch(session, lyricsUrl(trackId, image));
  if (response.status === 404) {
    await response.arrayBuffer().catch(() => {});
    return { lyrics: [] };
  }
  const body = await readSpotifyJson(response, 'lyrics');
  const lines = Array.isArray(body?.lyrics?.lines) ? body.lyrics.lines : [];
  return { lyrics: lines.map(line => ({ startTimeMs: line.startTimeMs, words: line.words })) };
}

async function fetchCanvas(session, trackId) {
  const body = await pathfinder(session, 'canvas', CANVAS_HASH, { trackUri: `spotify:track:${trackId}` });
  const errors = body?.errors || [];
  if (errors.some(error => /not authorized|unauthorized/i.test(error?.message || ''))) throw httpError(401, STALE_COOKIES_MESSAGE);
  const canvas = body?.data?.trackUnion?.canvas;
  return { url: canvas?.url || null, type: canvas?.type || null };
}

function requireTrackId(url) {
  const trackId = String(url.searchParams.get('trackId') || '').trim();
  if (!/^[A-Za-z0-9]+$/.test(trackId)) throw httpError(400, 'Enter a valid Spotify trackId.');
  return trackId;
}

async function fetchAccount(session) {
  const [profileBody, accountBody] = await Promise.all([
    pathfinder(session, 'profileAttributes', PROFILE_HASH),
    pathfinder(session, 'accountAttributes', ACCOUNT_HASH).catch(error => {
      if (error.status === 401 || error.status === 429) throw error;
      return null;
    })
  ]);
  const profile = profileBody?.data?.me?.profile;
  if (!profile?.username) {
    const errors = profileBody?.errors || [];
    if (errors.some(error => /not authorized|unauthorized/i.test(error?.message || '')) || profileBody?.data?.me === null) {
      throw httpError(401, STALE_COOKIES_MESSAGE);
    }
    throw httpError(502, errors[0]?.message ? `Spotify profile: ${errors[0].message}` : 'Spotify did not return account details.');
  }
  const account = accountBody?.data?.me?.account;
  const product = String(account?.attributes?.catalogue || account?.product || '').toLowerCase();
  let stats = null;
  try {
    const response = await internalFetch(session, `https://spclient.wg.spotify.com/user-profile-view/v3/profile/${encodeURIComponent(profile.username)}?playlist_limit=0&artist_limit=0&episode_limit=1&market=from_token`, {});
    if (response.ok) stats = await response.json().catch(() => null);
    else await response.arrayBuffer().catch(() => {});
  } catch { /* Public stats are optional. */ }
  const images = [...(profile.avatar?.sources || [])]
    .filter(source => source?.url)
    .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0))
    .map(source => ({ url: source.url, width: source.width, height: source.height }));
  if (!images.length && stats?.image_url) images.push({ url: stats.image_url });
  return {
    id: profile.username,
    display_name: profile.name || profile.username,
    uri: profile.uri || `spotify:user:${profile.username}`,
    product: product || 'unknown',
    images,
    ...(stats ? {
      followers: { total: Number(stats.followers_count) || 0 },
      following_total: Number(stats.following_count) || 0,
      playlists_total: Number(stats.total_public_playlists_count) || 0
    } : {})
  };
}

function connectionIdFrom(headers) {
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === 'spotify-connection-id') return Array.isArray(value) ? value[0] : value;
  }
  return '';
}

function openDealer(accessToken) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`wss://dealer.spotify.com/?access_token=${encodeURIComponent(accessToken)}`);
    let settled = false;
    let timer;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('error', onError);
      socket.removeEventListener('close', onClose);
      callback(value);
    };
    timer = setTimeout(() => {
      finish(reject, httpError(504, 'Timed out waiting for the Spotify playback connection.'));
      socket.close();
    }, 10_000);
    const onMessage = event => {
      let message;
      try {
        const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8');
        message = JSON.parse(text);
      } catch { return; }
      if (message?.type !== 'message') return;
      const connectionId = connectionIdFrom(message.headers);
      if (connectionId && message.uri?.startsWith('hm://pusher/v1/connections/')) finish(resolve, { socket, connectionId });
    };
    const onError = () => finish(reject, httpError(502, 'Could not connect to the Spotify playback service.'));
    const onClose = () => finish(reject, httpError(502, 'The Spotify playback connection closed before it was ready.'));
    socket.addEventListener('message', onMessage);
    socket.addEventListener('error', onError);
    socket.addEventListener('close', onClose);
  });
}

async function fetchConnectCluster(session) {
  const current = await getSession(session.spDc);
  if (current.connectCluster && Date.now() - current.connectClusterAt < CONNECT_CACHE_MS) return current.connectCluster;
  if (!current.connectRefreshing) {
    current.connectRefreshing = (async () => {
      const { socket, connectionId } = await openDealer(current.accessToken);
      const url = `https://spclient.wg.spotify.com/connect-state/v1/devices/${current.deviceId}-observer`;
      const observerHeaders = { 'X-Spotify-Connection-Id': connectionId };
      try {
        const response = await internalFetch(current, url, {
          method: 'PUT',
          headers: { ...observerHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            member_type: 'CONNECT_STATE',
            device: { device_info: { capabilities: { can_be_player: false, hidden: true, needs_full_player_state: true } } }
          })
        });
        const cluster = await readSpotifyJson(response, 'connect state');
        current.connectCluster = cluster;
        current.connectClusterAt = Date.now();
        return cluster;
      } finally {
        try {
          const cleanup = await internalFetch(current, url, { method: 'DELETE', headers: observerHeaders, signal: AbortSignal.timeout(3000) });
          await cleanup.arrayBuffer().catch(() => {});
        } catch { /* Best effort observer cleanup. */ }
        socket.close();
      }
    })().finally(() => { current.connectRefreshing = null; });
  }
  return current.connectRefreshing;
}

function isAdPlayer(player, cluster, raw) {
  const parts = player?.track?.metadata || {};
  const uris = [player?.track?.uri, parts.uri, parts.entity_uri].map(value => String(value || '').toLowerCase());
  if (uris.some(uri => /^spotify:(?:ad|advertisement)(?::|$)/.test(uri))) return true;
  const flag = value => /^(?:1|true|yes)$/i.test(String(value ?? ''));
  if ([raw?.is_ad, raw?.is_advertisement, cluster?.is_ad, cluster?.is_advertisement, player?.is_ad, player?.is_advertisement].some(flag)) return true;
  if ([parts.is_ad, parts.is_advertisement, parts.ad, parts.is_audio_ad, parts.advertisement].some(flag)) return true;
  if (parts.ad_id || parts.advertisement_id || parts.ad_type) return true;
  const type = String(raw?.currently_playing_type || cluster?.currently_playing_type || parts.content_type || parts.media_type || '').toLowerCase();
  return /^(?:ad|advertisement|audio_ad|video_ad)$/.test(type);
}

export function normalizeNowPlaying(raw, now = Date.now()) {
  const cluster = raw?.cluster || raw;
  const player = cluster?.player_state;
  if (!player) return null;
  const parts = player.track?.metadata || {};
  const duration = Number(parts.duration) || Number(player.duration) || 0;
  const playing = Boolean(player.is_playing) && !player.is_paused;
  const stateTimestamp = Number(player.timestamp) || 0;
  const serverTimestamp = Number(cluster.server_timestamp_ms) || now;
  let progress = Number(player.position_as_of_timestamp) || 0;
  if (playing) {
    if (stateTimestamp > 0 && serverTimestamp > stateTimestamp) progress += serverTimestamp - stateTimestamp;
    progress += Math.max(0, now - serverTimestamp);
  }
  progress = Math.round(Math.max(0, Math.min(progress, duration || progress)));
  const activeDevice = cluster.devices?.[cluster.active_device_id];
  if (isAdPlayer(player, cluster, raw)) {
    return {
      timestamp: now,
      device: { name: activeDevice?.name || '' },
      progress_ms: progress,
      is_playing: playing,
      currently_playing_type: 'ad',
      is_ad: true,
      item: null
    };
  }
  const match = /^spotify:(track|episode):(.+)$/.exec(player?.track?.uri || '');
  if (!match) return null;
  const id = match[2];
  const isEpisode = match[1] === 'episode';
  const artists = [];
  for (let i = 0; ; i++) {
    const name = parts[i ? `artist_name:${i}` : 'artist_name'];
    if (!name) break;
    artists.push({ name });
  }
  let image = parts.image_large_url || parts.image_url || '';
  if (image.startsWith('spotify:image:')) image = `https://i.scdn.co/image/${image.slice('spotify:image:'.length)}`;
  const images = image ? [{ url: image }] : [];
  return {
    timestamp: now,
    device: { name: activeDevice?.name || '' },
    progress_ms: progress,
    is_playing: playing,
    currently_playing_type: isEpisode ? 'episode' : 'track',
    item: {
      id,
      uri: player.track.uri,
      type: isEpisode ? 'episode' : 'track',
      name: parts.title || parts.name || '',
      duration_ms: duration,
      artists: isEpisode ? [{ name: parts.show_name || parts.artist_name || '' }] : artists,
      album: { name: isEpisode ? (parts.show_name || '') : (parts.album_title || ''), images },
      images,
      external_urls: { spotify: `https://open.spotify.com/${isEpisode ? 'episode' : 'track'}/${id}` }
    }
  };
}

export function requestCredentials(url, request) {
  const read = name => {
    const value = request.headers?.[name];
    return String(Array.isArray(value) ? value[0] : value || '').trim();
  };
  const spDc = String(url.searchParams.get('sp_dc') || '').trim() || read('x-flowapple-sp-dc');
  if (!spDc) throw httpError(401, 'Not authenticated. Log in first.');
  return { spDc: validateSpDc(spDc) };
}

export async function handleRequest(request, response) {
  try {
    applyCors(request, response);
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      return response.end();
    }
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/api/spotify/access-token' && request.method === 'POST') {
      const body = await readBody(request).catch(() => ({}));
      const sp_dc = validateSpDc(url.searchParams.get('sp_dc') || body?.sp_dc);
      const session = await getSession(sp_dc);
      return sendJson(response, 200, {
        access_token: session.accessToken,
        expires_in: Math.max(60, Math.floor((session.expiresAt - Date.now()) / 1000))
      });
    }
    if (url.pathname === '/api/spotify/account' && request.method === 'GET') {
      const credentials = requestCredentials(url, request);
      return sendJson(response, 200, await fetchAccount(await getSession(credentials.spDc)));
    }
    if (url.pathname === '/api/spotify/player/currently-playing' && request.method === 'GET') {
      const credentials = requestCredentials(url, request);
      const playing = normalizeNowPlaying(await fetchConnectCluster(await getSession(credentials.spDc)));
      if (!playing) {
        response.writeHead(204, { 'Cache-Control': 'no-store' });
        return response.end();
      }
      return sendJson(response, 200, playing);
    }
    if (url.pathname === '/api/spotify/lyrics' && request.method === 'GET') {
      const credentials = requestCredentials(url, request);
      const trackId = requireTrackId(url);
      const rawImage = String(url.searchParams.get('image') || '').trim();
      const image = /^https?:\/\//i.test(rawImage) ? rawImage : '';
      return sendJson(response, 200, await fetchLyrics(await getSession(credentials.spDc), trackId, image));
    }
    if (url.pathname === '/api/spotify/canvas' && request.method === 'GET') {
      const credentials = requestCredentials(url, request);
      const trackId = requireTrackId(url);
      return sendJson(response, 200, await fetchCanvas(await getSession(credentials.spDc), trackId));
    }
    if (url.pathname.startsWith('/api/')) return sendJson(response, 404, { error: 'Not found.' });
    if (request.method !== 'GET' && request.method !== 'HEAD') return sendJson(response, 405, { error: 'Method not allowed.' });
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    } catch {
      throw httpError(400, 'Invalid path.');
    }
    let relativePath = decodedPath.replace(/^\/+/, '');
    if (/^(?:index|callback|canvas|lyric|player|player-design)$/.test(relativePath)) relativePath += '.html';
    if (!PUBLIC_FILE.test(relativePath)) return sendJson(response, 404, { error: 'Not found.' });
    const file = normalize(join(root, relativePath));
    if (!file.startsWith(root)) return sendJson(response, 403, { error: 'Forbidden.' });
    const info = await stat(file);
    if (!info.isFile()) return sendJson(response, 404, { error: 'Not found.' });
    response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
    if (request.method === 'HEAD') return response.end();
    response.end(await readFile(file));
  } catch (error) {
    if (response.headersSent) return response.end();
    if (error?.status) {
      const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
      if (error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      response.writeHead(error.status, headers);
      return response.end(JSON.stringify({ error: error.message, ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) }));
    }
    sendJson(response, 500, { error: error instanceof SyntaxError ? 'Invalid request.' : 'FlowApple could not complete that request.' });
  }
}

if (!process.env.VERCEL && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  http.createServer(handleRequest).listen(port, '127.0.0.1', () => console.log(`FlowApple is running at http://localhost:${port}`));
}
