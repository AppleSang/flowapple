<p align="center">
  <img src="https://github.com/user-attachments/assets/c5df1c48-4b63-4724-8936-471b8d9aa24f" alt="FlowApple" />
</p>

<p align="center">
  <s>\-------------------------------------------------------------------------------/</s>
</p>


## Features
- Hide On Pause
- Display Canvas and Lyric
- Login with Client ID (OAuth PKCE, no Client Secret) or with a Spotify cookie `sp_dc` (local server or Vercel)


## How to install
- Step 1: Go to [FlowApple](https://applesang.github.io/flowapple/) And Follow The Guide Setup In That
- Step 2: Choose Mode "Widget Player" And Copy URL Link Widget
- Step 3: Add This In OBS Via "Browser Source"
- Step 4: Customize Scale Or Location And Done 🎉

## Spotify login
### Client ID login (OAuth PKCE)
1. Create a Spotify app and add the Redirect URI shown on the login page (`https://your-domain/callback.html`).
2. Enter only the Client ID on the login page. No Client Secret is needed.
3. After Spotify redirects back, open a widget from that same browser. OAuth tokens stay in this browser's
   local storage, not in widget URLs. For OBS or another browser, use cookie login below.

## Cookie login (`sp_dc`)
Cookie login uses the FlowApple API for account info, now-playing data, lyrics, and canvas.

### Deploy on Vercel (recommended)
1. Import this repository on [Vercel](https://vercel.com/new) and deploy it (no build command or environment variables needed).
2. Open your Vercel URL (for example `https://your-project.vercel.app`). The page calls `/api/*` on the same domain.
3. Copy a fresh `sp_dc` cookie from `open.spotify.com` and enter it in **Login with Spotify cookies**.
4. The page shows your Spotify account and current playback. Use **Open widget dashboard** to open Player, Canvas, or Lyric in cookie mode.

If you keep using `https://applesang.github.io/flowapple/`, it calls `https://flowapple.vercel.app`
by default. GitHub Pages is static and cannot host `/api/*` itself.

### Put cookies in the URL (for OBS)
Paste a widget URL with `sp_dc` in the query string:

```
https://flowapple.vercel.app/player.html?sp_dc=YOUR_SP_DC
```

Replace `player.html` with `canvas.html` or `lyric.html`. The same format works on
`https://applesang.github.io/flowapple/player.html?...` and opens the OBS Browser Source directly without
the login form. URL-encode the value if it contains special characters. The cookie is passed as a query
parameter in every FlowApple API request (`?sp_dc=...`), is not saved to browser storage when it comes
from the URL, and is kept in the URL of every internal button and link between the login page, widget
dashboard, and widgets (saved login cookies are also kept in those URLs). Cookies entered in the login
form are still saved locally.

Anyone who has the URL can use your Spotify cookie, and URLs can be kept in browser history or server
logs. Keep it private and do not show the URL on stream.

### Run locally
1. Install Node.js 24 or newer, open this folder, then run `npm start`.
2. Open `http://localhost:4173` and log in with a fresh `sp_dc`.

Stateless API requests carry your cookie in the request URL so Vercel Functions work across cold starts.
Do not share your cookie or commit it.

## Credit
- Widget Player Base From Code [Spotify Widget](https://github.com/nuttylmao/spotify-widget) by [NuttyLmao](https://github.com/nuttylmao)

## CSS For Widget
```
#mainContainer {
  filter: none !important;
  background: transparent !important;
  background-color: transparent !important;
}
```
<img width="1151" height="454" alt="image" src="https://github.com/user-attachments/assets/6ab68d49-0226-46ee-b7b4-2c34eea09880" />



### You can open "Issues" to report bug/error or request new features






