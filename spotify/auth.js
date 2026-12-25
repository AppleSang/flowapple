import { SpotifyError } from './models.js';

export async function exchangeWebCookies(credentials) {
  let response;
  try {
    response = await fetch('/api/spotify/access-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials)
    });
  } catch {
    throw new SpotifyError('Unable to reach FlowApple. Check your connection and that the local server is running.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new SpotifyError(body.error || 'Spotify rejected these session cookies.', { status: response.status, retryAfter: body.retryAfter });
  return body;
}
