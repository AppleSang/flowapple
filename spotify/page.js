import { spotifyTokenManager } from './tokenManager.js';
import { spotifyClient } from './client.js';

export async function requireSpotifyLogin() {
  if (await spotifyTokenManager.isLoggedIn()) return true;
  if (await spotifyTokenManager.autoLogin()) return true;
  return showSpotifyLogin();
}

export function showSpotifyLogin() {
  return new Promise(resolve => {
    const dialog = document.createElement('div');
    dialog.innerHTML = `<style>.flowapple-login{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:#000b;font:16px Arial;color:#fff}.flowapple-login form{width:min(92vw,420px);padding:24px;border-radius:14px;background:#202020;box-shadow:0 15px 45px #000}.flowapple-login label,.flowapple-login input{display:block;width:100%;margin:10px 0}.flowapple-login input{box-sizing:border-box;padding:10px;border:1px solid #666;border-radius:7px;background:#111;color:#fff}.flowapple-login button{margin:8px 6px 0 0;padding:10px 14px;border:0;border-radius:7px;background:#1db954;color:white;cursor:pointer}.flowapple-login .secondary{background:#555}.flowapple-login .danger{background:#b52c37}.flowapple-login .error{color:#ff9b9b}.flowapple-login .muted{color:#bbb;font-size:13px}.flowapple-login .account-info{display:none;margin-top:16px;padding-top:14px;border-top:1px solid #444}.flowapple-login .account-info img{width:48px;height:48px;border-radius:50%;margin-right:10px;vertical-align:middle}.flowapple-login .account-info strong{color:#84eaa8}.flowapple-login .connection-ok{color:#84eaa8}.flowapple-login .connection-err{color:#ff9696}</style><div class="flowapple-login"><form><h2>Spotify Player Login</h2><p class="muted">Cookies are saved in this browser. Closing or reloading the page does not sign you out.</p><label>sp_dc<input name="sp_dc" type="password" required autocomplete="off"></label><label>sp_key<input name="sp_key" type="password" required autocomplete="off"></label><button type="submit">Login</button><button class="secondary" type="button" data-test>Test Connection</button><button class="danger" type="button" data-logout>Logout</button><p role="status"></p></form><div class="account-info"><img alt="Profile"><strong></strong><p class="muted"></p></div></div>`;
    document.body.append(dialog);
    const form = dialog.querySelector('form');
    const status = dialog.querySelector('[role=status]');
    const accountInfo = dialog.querySelector('.account-info');
    const accountImg = accountInfo.querySelector('img');
    const accountName = accountInfo.querySelector('strong');
    const accountType = accountInfo.querySelector('.muted');
    const run = async save => {
      const credentials = Object.fromEntries(new FormData(form));
      if (!credentials.sp_dc?.trim()) { status.textContent = 'Enter your sp_dc cookie.'; status.className = 'error'; return; }
      if (!credentials.sp_key?.trim()) { status.textContent = 'Enter your sp_key cookie.'; status.className = 'error'; return; }
      form.querySelectorAll('button').forEach(button => button.disabled = true);
      try {
        if (save) await spotifyTokenManager.login(credentials); else await spotifyTokenManager.refresh(credentials);
        const profile = await spotifyClient.getProfile();
        status.textContent = save ? '' : 'Connection successful.';
        status.className = save ? '' : 'error';
        if (save) {
          accountImg.src = profile.images?.[0]?.url || 'texturepack/icons8-music-heart-96.png';
          accountName.textContent = `✓ Logged in as ${profile.display_name || profile.id}`;
          accountType.textContent = `${profile.product === 'premium' ? 'Premium' : 'Free'} account · Token expires ${new Date(spotifyTokenManager.expiresAt).toLocaleString()}`;
          accountInfo.style.display = 'block';
          resolve(true);
          dialog.remove();
        }
      } catch (error) { status.textContent = error.message || 'Unable to log in.'; status.className = 'error'; }
      finally { form.querySelectorAll('button').forEach(button => button.disabled = false); }
    };
    form.addEventListener('submit', event => { event.preventDefault(); run(true); });
    form.querySelector('[data-test]').addEventListener('click', () => run(false));
    form.querySelector('[data-logout]').addEventListener('click', async () => {
      await spotifyTokenManager.logout();
      accountInfo.style.display = 'none';
      status.textContent = 'Logged out.';
      status.className = '';
      form.reset();
    });
  });
}
