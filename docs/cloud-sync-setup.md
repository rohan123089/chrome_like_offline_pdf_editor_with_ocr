# Cloud sync without a database (Google Drive)

Users keep PDFs in **their own Google Drive**. You do not host files or run a database.

## What users get

1. Open the app (desktop `.exe`, `Start-Web.bat`, or a hosted URL)
2. Connect Google Drive once
3. Save / open PDFs from the app folder **Offline PDF Editor**
4. Same Google account → same files on every device

Editable overlays are stored next to each PDF as `Something.edit.json`.

## What you set up once

### 1) Host the static app (optional; not required for desktop Drive)

Publish this repo root to any static host, for example:

- GitHub Pages (this repo includes `.github/workflows/pages.yml` — enable Pages with **Source: GitHub Actions**)
- Cloudflare Pages
- Netlify
- Any cheap static file host

After Pages is live, open the site root (redirects to the editor) or
`…/chrome_like_offline_pdf_editor.html`.

Local test: double-click `Start-Web.bat` → `http://localhost:8080/...`

The desktop app can Connect Drive via **loopback OAuth** (`http://127.0.0.1:<port>/oauth/callback`). Browser / hosted use remains supported.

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
8. Copy the **Client ID** (looks like `123456789-abc.apps.googleusercontent.com`)

Paste the Client ID in Account → Save Client ID → Connect Google Drive.

## Desktop vs web

| Launcher | Drive |
|---|---|
| `Open PDF Editor.bat` / installed `.exe` | Loopback OAuth in Electron |
| `Start-Web.bat` / hosted HTTPS | Google Identity Services in the browser |

## Privacy notes

- Scope is `drive.file` (app-created/opened files) plus email for the account label.
- Share via Drive creates an **anyone with the link** permission when you use Share.
- Access tokens are stored in `sessionStorage` for the browser session.
