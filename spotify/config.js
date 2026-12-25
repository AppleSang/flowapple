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
