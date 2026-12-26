const API_BASE_KEY = 'flowapple_api_base';
const DEFAULT_REMOTE_API = 'https://flowapple.vercel.app';

export function isStaticHosting() {
  return location.hostname.endsWith('.github.io');
}

export function getApiBase() {
  try {
    const saved = localStorage.getItem(API_BASE_KEY);
    const clean = saved?.trim().replace(/\/+$/, '');
    // Ignore old defaults that pointed GitHub Pages at a local server.
    if (clean && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(clean)) return clean;
  } catch { /* ignore */ }
  return isStaticHosting() ? DEFAULT_REMOTE_API : '';
}

export function setApiBase(value) {
  const clean = String(value || '').trim().replace(/\/+$/, '');
  try {
    if (clean) localStorage.setItem(API_BASE_KEY, clean);
    else localStorage.removeItem(API_BASE_KEY);
  } catch { /* ignore */ }
  return getApiBase();
}

export function apiUrl(path) {
  return `${getApiBase()}${path}`;
}

export function getUrlCredentials() {
  try {
    const query = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const sp_dc = (query.get('sp_dc') || hash.get('sp_dc') || '').trim();
    return sp_dc ? { sp_dc } : null;
  } catch {
    return null;
  }
}

export function appendCredentials(url, credentials) {
  if (!credentials?.sp_dc) return url;
  const query = new URLSearchParams({ sp_dc: credentials.sp_dc }).toString();
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}
