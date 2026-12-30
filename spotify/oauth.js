import { clearCredentials } from './storage.js';

const PENDING_KEY = 'flowapple_oauth_pending';
const TOKEN_KEY = 'flowapple_oauth_tokens';
let cachedToken = null;

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getOAuthRedirectUri() {
  return new URL('callback.html', location.href).href;
}

export async function createOAuthPending(clientId) {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(64)));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return {
    clientId,
    state,
    verifier,
    redirectUri: getOAuthRedirectUri(),
    challenge: base64Url(new Uint8Array(digest))
  };
}

export function saveOAuthPending(pending) {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
}

export function loadOAuthPending() {
  try {
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
    return pending?.clientId && pending?.verifier && pending?.state ? pending : null;
  } catch {
    return null;
  }
}

export function clearOAuthPending() {
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
}

export function loadOAuthSession() {
  try {
    const session = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    return session?.clientId && session?.refreshToken ? session : null;
  } catch {
    return null;
  }
}

export function saveOAuthSession({ clientId, refreshToken }) {
  cachedToken = null;
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ clientId, refreshToken }));
  clearCredentials();
}

export function clearOAuthSession() {
  cachedToken = null;
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export function hasOAuthSession() {
  return Boolean(loadOAuthSession());
}

function tokenError(data, status) {
  const error = new Error(data?.error_description || data?.error || `Spotify login failed (${status}).`);
  error.status = status;
  return error;
}

export async function exchangeOAuthCode({ code, verifier, clientId, redirectUri }) {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw tokenError(data, response.status);
  if (!data.refresh_token) throw new Error('Spotify did not return a refresh token. Remove the app from your Spotify account and log in again.');
  saveOAuthSession({ clientId, refreshToken: data.refresh_token });
  if (data.access_token) {
    cachedToken = {
      accessToken: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      clientId
    };
  }
  return data;
}

export async function getOAuthAccessToken({ forceRefresh = false } = {}) {
  const session = loadOAuthSession();
  if (!session) return null;
  if (!forceRefresh && cachedToken?.clientId === session.clientId && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.accessToken;
  }
  let response;
  try {
    response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken,
        client_id: session.clientId
      })
    });
  } catch {
    throw new Error('Unable to reach Spotify. Check your connection.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if ([400, 401, 403].includes(response.status)) clearOAuthSession();
    throw tokenError(data, response.status);
  }
  if (data.refresh_token && data.refresh_token !== session.refreshToken) {
    saveOAuthSession({ clientId: session.clientId, refreshToken: data.refresh_token });
  }
  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    clientId: session.clientId
  };
  return cachedToken.accessToken;
}

export async function oauthFetch(url, options = {}) {
  const send = token => fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${token}` }
  });
  let token = await getOAuthAccessToken();
  if (!token) {
    const error = new Error('Spotify session not found. Log in with your Client ID again.');
    error.status = 401;
    throw error;
  }
  let response = await send(token);
  if (response.status === 401) {
    token = await getOAuthAccessToken({ forceRefresh: true });
    response = await send(token);
    if (response.status === 401) {
      clearOAuthSession();
      const error = new Error('Spotify rejected this login. Log in with your Client ID again.');
      error.status = 401;
      throw error;
    }
  }
  return response;
}
