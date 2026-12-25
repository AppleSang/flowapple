import { SpotifyError } from './models.js';
import { apiUrl, appendCredentials } from './config.js';

export async function exchangeWebCookies(credentials) {
  let response;
  try {
    response = await fetch(appendCredentials(apiUrl('/api/spotify/access-token'), credentials), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials)
    });
  } catch {
    throw new SpotifyError('Unable to reach the FlowApple server. Check your connection or the API URL.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new SpotifyError(body.error || 'Spotify rejected these session cookies.', { status: response.status, retryAfter: body.retryAfter });
  return body;
}
