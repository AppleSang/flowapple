const API_BASE_KEY = 'flowapple_api_base';
const LOCAL_API = 'http://localhost:4173';

function isLocalHost() {
  return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

export function getApiBase() {
  try {
    const saved = localStorage.getItem(API_BASE_KEY);
    if (saved) return saved.replace(/\/+$/, '');
  } catch { /* ignore */ }
  return isLocalHost() ? '' : LOCAL_API;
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
