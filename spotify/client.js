import { SPOTIFY_API_BASE, SpotifyError } from './models.js';
import { spotifyTokenManager } from './tokenManager.js';
import { loadCredentials } from './storage.js';
import { apiUrl, appendCredentials, getUrlCredentials } from './config.js';

const MAX_RETRIES = 3;
const BASE_RETRY_DELAY = 2000;

export class SpotifyClient {
  constructor(tokenManager = spotifyTokenManager) { this.tokenManager = tokenManager; this.rateLimitedUntil = 0; this.useProxy = true; }

  activeCredentials() {
    return this.tokenManager.lastCredentials || this.tokenManager.credentials || getUrlCredentials() || loadCredentials();
  }

  withCredentials(url) {
    return appendCredentials(url, this.activeCredentials());
  }

  async request(path, options = {}, retried = false, attempt = 0) {
    if (Date.now() < this.rateLimitedUntil) {
      const retryAfter = Math.ceil((this.rateLimitedUntil - Date.now()) / 1000);
      throw new SpotifyError(`Spotify is rate limiting requests. Retrying in ${retryAfter}s.`, { status: 429, retryAfter });
    }
    const token = await this.tokenManager.getAccessToken({ forceRefresh: retried });
    if (!token) throw new SpotifyError('Please log in to Spotify first.', { status: 401 });
    let response;
    try {
      if (this.useProxy) {
        const proxyUrl = `/api/spotify/proxy${path}${path.includes('?') ? '&' : '?'}method=${options.method || 'GET'}`;
        response = await fetch(this.withCredentials(apiUrl(proxyUrl)), { method: options.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: options.body ? JSON.stringify(options.body) : undefined });
      } else {
        response = await fetch(`${SPOTIFY_API_BASE}${path}`, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
      }
    } catch { throw new SpotifyError('Network error while contacting Spotify.'); }
    if (response.status === 401 && !retried) return this.request(path, options, true, attempt);
    if (response.status === 429) {
      const retryAfter = Math.max(BASE_RETRY_DELAY / 1000, Number(response.headers.get('Retry-After')) || 15);
      const delay = Math.min(BASE_RETRY_DELAY * Math.pow(2, attempt), 30000);
      this.rateLimitedUntil = Date.now() + delay;
      if (attempt < MAX_RETRIES) {
        await new Promise(r => setTimeout(r, delay));
        return this.request(path, options, retried, attempt + 1);
      }
      throw new SpotifyError(`Spotify is rate limiting requests. Retrying in ${retryAfter}s.`, { status: 429, retryAfter });
    }
    if (!response.ok && response.status !== 204) throw new SpotifyError(`Spotify request failed (${response.status}).`, { status: response.status });
    return response;
  }

  async getFromServer(path) {
    let response;
    try {
      response = await fetch(this.withCredentials(apiUrl(path)), { cache: 'no-store' });
    } catch {
      throw new SpotifyError('Network error while contacting FlowApple.');
    }
    if (response.status === 204) return null;
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new SpotifyError(body?.error || `Spotify request failed (${response.status}).`, {
        status: response.status,
        retryAfter: body?.retryAfter
      });
    }
    return body;
  }

  get(path) { return this.request(path).then(response => response.status === 204 ? null : response.json()); }
  getProfile() { return this.getFromServer('/api/spotify/account'); }
  getCurrentlyPlaying() { return this.getFromServer('/api/spotify/player/currently-playing'); }
  getLyrics(trackId, imageUrl = '') {
    const query = new URLSearchParams({ trackId });
    if (imageUrl) query.set('image', imageUrl);
    return this.getFromServer(`/api/spotify/lyrics?${query}`);
  }
  getCanvas(trackId) { return this.getFromServer(`/api/spotify/canvas?trackId=${encodeURIComponent(trackId)}`); }
  getTrack(id) { return this.get(`/tracks/${encodeURIComponent(id)}`); }
}

export const spotifyClient = new SpotifyClient();
