import { SpotifyError } from './models.js';
import { spotifyTokenManager } from './tokenManager.js';
import { loadCredentials } from './storage.js';
import { apiUrl, appendCredentials, getUrlCredentials } from './config.js';

export class SpotifyClient {
  constructor(tokenManager = spotifyTokenManager) {
    this.tokenManager = tokenManager;
  }

  activeCredentials(credentials) {
    return credentials || this.tokenManager.credentials || getUrlCredentials() || loadCredentials();
  }

  withCredentials(url, credentials) {
    return appendCredentials(url, this.activeCredentials(credentials));
  }

  async getFromServer(path, credentials) {
    let response;
    try {
      response = await fetch(this.withCredentials(apiUrl(path), credentials), { cache: 'no-store' });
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

  getProfile(credentials) { return this.getFromServer('/api/spotify/account', credentials); }
  getCurrentlyPlaying() { return this.getFromServer('/api/spotify/player/currently-playing'); }
  getLyrics(trackId, imageUrl = '') {
    const query = new URLSearchParams({ trackId });
    if (imageUrl) query.set('image', imageUrl);
    return this.getFromServer(`/api/spotify/lyrics?${query}`);
  }
  getCanvas(trackId) { return this.getFromServer(`/api/spotify/canvas?trackId=${encodeURIComponent(trackId)}`); }
}

export const spotifyClient = new SpotifyClient();
