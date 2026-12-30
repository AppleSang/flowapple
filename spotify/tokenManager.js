import { exchangeWebCookies } from './auth.js';
import { saveCredentials, loadCredentials, clearCredentials } from './storage.js';
import { getUrlCredentials } from './config.js';
import { clearOAuthSession } from './oauth.js';

const REFRESH_BUFFER_MS = 60_000;

export class SpotifyTokenManager {
  constructor() {
    this.token = null;
    this.credentials = null;
    this.refreshing = new Map();
    this.loginSeq = 0;
  }

  async login(credentials, { persist = true, verify = null } = {}) {
    const seq = ++this.loginSeq;
    const token = await this.refresh(credentials);
    const verified = verify ? await verify() : true;
    if (seq !== this.loginSeq) return null;
    this.credentials = credentials;
    this.token = token;
    if (persist) {
      saveCredentials(credentials);
      clearOAuthSession();
    }
    return verified;
  }

  async getAccessToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && this.token && Date.now() < this.token.expiresAt - REFRESH_BUFFER_MS) return this.token.accessToken;
    if (!this.credentials) return null;
    const credentials = this.credentials;
    const token = await this.refresh(credentials);
    if (this.credentials?.sp_dc === credentials.sp_dc) this.token = token;
    return token.accessToken;
  }

  async isLoggedIn() {
    try { return Boolean(await this.getAccessToken()); } catch { return false; }
  }

  async logout() {
    this.loginSeq++;
    this.token = null;
    this.credentials = null;
    this.refreshing.clear();
    clearCredentials();
  }

  get expiresAt() {
    return this.token?.expiresAt || null;
  }

  async refresh(credentials) {
    const key = credentials.sp_dc;
    if (this.refreshing.has(key)) return this.refreshing.get(key);
    const request = exchangeWebCookies(credentials)
      .then(result => ({ accessToken: result.access_token, expiresAt: Date.now() + result.expires_in * 1000 }))
      .finally(() => { if (this.refreshing.get(key) === request) this.refreshing.delete(key); });
    this.refreshing.set(key, request);
    return request;
  }

  async autoLogin() {
    const urlCredentials = getUrlCredentials();
    if (urlCredentials) {
      try { return Boolean(await this.login(urlCredentials, { persist: false })); } catch { return false; }
    }
    const saved = loadCredentials();
    if (!saved) return false;
    try {
      return Boolean(await this.login(saved));
    } catch (error) {
      if ([400, 401, 403].includes(error?.status)) clearCredentials();
      return false;
    }
  }
}

export const spotifyTokenManager = new SpotifyTokenManager();
