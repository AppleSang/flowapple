const STORAGE_KEY = 'flowapple_spotify_credentials';

export function saveCredentials(credentials) {
  try {
    const data = JSON.stringify({
      sp_dc: credentials.sp_dc || '',
      sp_key: credentials.sp_key || ''
    });
    localStorage.setItem(STORAGE_KEY, btoa(unescape(encodeURIComponent(data))));
    return true;
  } catch {
    return false;
  }
}

export function loadCredentials() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(decodeURIComponent(escape(atob(raw))));
  } catch {
    return null;
  }
}

export function clearCredentials() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}
