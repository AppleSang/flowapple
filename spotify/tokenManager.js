import { exchangeWebCookies } from './auth.js';
import { saveCredentials, loadCredentials, clearCredentials } from './storage.js';
import { getUrlCredentials } from './config.js';

const REFRESH_BUFFER_MS = 60_000;

export class SpotifyTokenManager {
  constructor() {
    this.token = null;
    this.credentials = null;
    this.lastCredentials = null;
    this.refreshing = null;
  }

  async login(credentials, { persist = true } = {}) {
    await this.refresh(credentials);
    this.credentials = credentials;
    if (persist) saveCredentials(credentials);
  }

  async getAccessToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && this.token && Date.now() < this.token.expiresAt - REFRESH_BUFFER_MS) return this.token.accessToken;
    if (!this.credentials) return null;
    await this.refresh(this.credentials);
    return this.token.accessToken;
  }

  async isLoggedIn() {
    try { return Boolean(await this.getAccessToken()); } catch { return false; }
  }

  async logout() {
    this.token = null;
    this.credentials = null;
    this.lastCredentials = null;
    clearCredentials();
  }

  get expiresAt() { return this.token?.expiresAt || null; }

  async refresh(credentials) {
    this.lastCredentials = credentials;
    if (!this.refreshing) {
      this.refreshing = exchangeWebCookies(credentials).then(result => {
        this.token = { accessToken: result.access_token, expiresAt: Date.now() + (result.expires_in * 1000) };
      }).finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  async autoLogin() {
    const urlCredentials = getUrlCredentials();
    if (urlCredentials) {
      try {
        await this.login(urlCredentials, { persist: false });
        return true;
      } catch {
        return false;
      }
    }
    const saved = loadCredentials();
    if (!saved) return false;
    try {
      await this.login(saved);
      return true;
    } catch (error) {
      if ([400, 401, 403].includes(error?.status)) clearCredentials();
      return false;
    }
  }
}

export const spotifyTokenManager = new SpotifyTokenManager();
