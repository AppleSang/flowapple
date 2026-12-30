export class SpotifyError extends Error {
  constructor(message, { status, retryAfter } = {}) {
    super(message);
    this.name = 'SpotifyError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
