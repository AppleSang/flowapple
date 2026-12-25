# FlowApple

FlowApple displays Spotify playback, Canvas, and lyrics in browser sources such as OBS.

## Spotify Web-session login

FlowApple logs in with the Spotify Web session cookies `sp_dc` and `sp_key`. It does not use Spotify OAuth, a Client ID, or a Client Secret. Cookies are saved in the browser's localStorage and restored automatically on page reload. Access tokens are cached in memory and refreshed automatically before expiration.

Run FlowApple from its included local server (static hosts such as GitHub Pages cannot exchange cookies with Spotify). Node.js 22 or newer is required; there are no npm dependencies to install.

```sh
npm start
```

Open `http://localhost:4173`, enter `sp_dc` and `sp_key`, then select **Login**. The page displays the signed-in Spotify account (name, ID, avatar, plan, followers, following, public playlists) and polls the currently playing track. Use **Test Connection** before saving the cookies if desired. After login, open the widget dashboard and use its Canvas, Lyric, or Widget Player links as OBS browser sources. The pages share the same browser profile and origin, so saved cookies are restored automatically.

The local server uses Spotify's current Web Player flow: it mints a TOTP v61 web token from `sp_dc`, requests a client token, loads account data through Pathfinder/spclient, and reads playback state through the Dealer WebSocket and Connect State observer. Spotify's public Web API (`api.spotify.com`) now rate-limits Web Player tokens, so FlowApple does not use it for account or currently-playing data. Spotify currently validates `sp_dc` only; `sp_key` is still required by FlowApple's login form for compatibility and is not sent to Spotify.

### Getting `sp_dc` and `sp_key`

1. Sign in at [open.spotify.com](https://open.spotify.com) in a desktop browser.
2. Open browser developer tools (F12), then go to the **Application** tab (Chrome/Edge) or **Storage** tab (Firefox).
3. In the left sidebar, expand **Cookies** and select `https://open.spotify.com`.
4. Copy the **Value** of the cookies named `sp_dc` and `sp_key`.
5. Paste both values into FlowApple and click **Login**.

> **Note:** Spotify can rotate or invalidate these cookies. If authentication fails after some time, repeat this process to obtain fresh values.

### Security warning

Treat `sp_dc` like a password: do not share it, paste it into a stream, commit it, or put it in an OBS URL. FlowApple saves `sp_dc` and `sp_key` in base64-encoded localStorage (key `flowapple_spotify_credentials`). The local server receives both cookies for login, sends only `sp_dc` to Spotify, and does not log or persist them to disk. Run the server only on a trusted computer or trusted HTTPS host. Browser storage cannot protect against malicious scripts running on the same origin, so keep the deployment trusted.

### Troubleshooting

- **Spotify rejected these cookies:** verify the values came from the same signed-in Spotify session and obtain fresh `sp_dc` and `sp_key` from browser developer tools.
- **Unable to reach FlowApple:** start the included server with `npm start`; static hosting cannot provide the required local API endpoints.
- **Spotify is rate limiting requests:** wait for the retry period shown in the error message and reduce the number of open widget sources.
- **Logged in but no song is shown:** start playback in Spotify on any device and confirm the account can access playback-state endpoints.
- **Session expires after reload:** ensure your browser allows localStorage for `localhost`. Incognito/private windows typically clear storage on close.
- **401 Unauthorized on API calls:** the access token expired. FlowApple auto-refreshes, but if `sp_dc` itself is invalid, re-login with fresh cookies.

### Tests

```sh
npm test
```

## Features

- Spotify Web-session login with `sp_dc` and `sp_key`, persistent localStorage, and silent startup login
- Account info: display name, ID, avatar, plan, followers, following, and public playlists
- Live currently-playing view with cover art, track, artists, device, progress, and idle/paused states
- Widget Player, Canvas, and Lyric browser sources
- Automatic web-token and client-token refresh, 401 retry, and rate-limit handling
- Base64-encoded cookie storage in browser localStorage

## Credit

Widget Player base from [Spotify Widget](https://github.com/nuttylmao/spotify-widget) by NuttyLmao.
