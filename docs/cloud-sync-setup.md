# Cloud sync without a database (Google Drive)

Users keep PDFs in **their own Google Drive**. You do not host files or run a database.

## What users get

1. Open the app (desktop `.exe` or `Start-Web.bat`)
2. Connect Google Drive once
3. Save / open PDFs from the app folder **Offline PDF Editor**
4. Same Google account → same files on every device (Drive is the sync layer; no app hosting required)

Editable overlays are stored next to each PDF as `Something.edit.json`.

## What you set up once

### 1) Run the app locally (no hosting)

- Desktop: `Open PDF Editor.bat` / packaged `.exe`
- Browser on this PC: `Start-Web.bat` → `http://localhost:8080/...`

The desktop app Connects Drive via **loopback OAuth** (`http://127.0.0.1:<port>/oauth/callback`).

Hosting the static HTML elsewhere is optional and not used by this repo’s CI.

### 2) Create a Google OAuth Client ID

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project (or pick one)
3. Enable **Google Drive API**
4. Configure **OAuth consent screen** (External is fine for testing; add test users)
5. Create credentials → **OAuth client ID** → type **Web application**
6. Under **Authorized JavaScript origins**, add:
   - `http://localhost:8080` (local testing via Start-Web.bat)
   - `https://your-hosted-domain.com` (production)
7. Under **Authorized redirect URIs**, add:
   - `http://127.0.0.1:17345/oauth/callback` (desktop Electron loopback)
8. Copy the **Client ID** (looks like `123456789-abc.apps.googleusercontent.com`) and, for the desktop app, the **Client secret**
9. On the OAuth consent screen, set Publishing status to **In production**. While it is in *Testing*, Google expires refresh tokens after 7 days, so the desktop app would ask you to sign in again weekly. (`drive.file` + email are non-sensitive scopes, so no verification review is needed.)

Paste the Client ID (and Client secret in the desktop app) in Account → Save Client ID → Connect Google Drive.

With the secret, the desktop app uses the authorization-code + PKCE flow and keeps a refresh token (encrypted with Windows `safeStorage` in the app's user-data folder), so Drive stays connected across restarts without opening a browser. Without it, Google access lasts about an hour and you'll be asked to Connect again.

## Desktop vs web

| Launcher | Drive |
|---|---|
| `Open PDF Editor.bat` / installed `.exe` | Loopback OAuth in Electron |
| `Start-Web.bat` / hosted HTTPS | Google Identity Services in the browser |

## Privacy notes

- Scope is `drive.file` (app-created/opened files) plus email for the account label.
- Share via Drive creates an **anyone with the link** permission when you use Share.
- Access tokens are stored in **localStorage** and silently refreshed (~hourly) while the app is open.
- If a request gets 401, the app renews the token (silent when possible, otherwise a short Google prompt) and retries — you should not need to Disconnect/Connect for normal use.
- Explicit **Disconnect** clears the linked account and revokes/deletes the desktop refresh token.
