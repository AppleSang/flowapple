const STORAGE_KEY = 'flowapple_spotify_credentials';

export function saveCredentials(credentials) {
  try {
    const data = JSON.stringify({ sp_dc: credentials.sp_dc || '' });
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
    const parsed = JSON.parse(decodeURIComponent(escape(atob(raw))));
    return parsed?.sp_dc ? { sp_dc: parsed.sp_dc } : null;
  } catch {
    return null;
  }
}

export function clearCredentials() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}
