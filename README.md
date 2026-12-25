<p align="center">
  <img src="https://github.com/user-attachments/assets/c5df1c48-4b63-4724-8936-471b8d9aa24f" alt="FlowApple" />
</p>

<p align="center">
  <s>\-------------------------------------------------------------------------------/</s>
</p>


## Features
- Hide On Pause
- Display Canvas and Lyric
- Login with Client ID / Client Secret (original flow) or with Spotify cookies `sp_dc` / `sp_key` (local server)


## How to install
- Step 1: Go to [FlowApple](https://applesang.github.io/flowapple/) And Follow The Guide Setup In That
- Step 2: Choose Mode "Widget Player" And Copy URL Link Widget
- Step 3: Add This In OBS Via "Browser Source"
- Step 4: Customize Scale Or Location And Done 🎉

## Cookie login (`sp_dc` / `sp_key`)
The original Client ID / Client Secret login still works and uses the same old theme. The cookie login
is an additional option for showing account info and now-playing data through the local Node server.

1. Install Node.js 22 or newer, open this folder, run `npm install` once (only needed if `node_modules` is missing), then `npm start`.
2. Keep the server running at `http://localhost:4173`. You can open that URL directly, or open
   `https://applesang.github.io/flowapple/` while the local server is running.
3. Copy fresh `sp_dc` and `sp_key` cookies from `open.spotify.com` and enter them in **Login with Spotify cookies**.
4. The page shows your Spotify account and current playback. Use **Open widget dashboard** to open Player, Canvas, or Lyric in cookie mode.
5. If the server runs on another port, fill in **FlowApple server URL** (or leave it blank for the default).

Cookie mode requires the local server because Spotify's token endpoint must be called server-side with the `sp_dc` cookie;
GitHub Pages alone is static and cannot host `/api/spotify/access-token`. Do not share your cookies or commit them.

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






