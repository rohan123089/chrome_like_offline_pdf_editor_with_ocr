# Cloud sync without a database (Google Drive)

Users keep PDFs in **their own Google Drive**. You do not host files or run a database.

## What users get

1. Open the web app (phone, tablet, or desktop browser)
2. Connect Google Drive once
3. Save / open PDFs from the app folder **Offline PDF Editor**
4. Same Google account → same files on every device

Editable overlays are stored next to each PDF as `Something.edit.json`.

## What you set up once

### 1) Host the static app (no backend)

Publish the inner app folder (`chrome_like_offline_pdf_editor_with_ocr/`) to any static host, for example:

- Cloudflare Pages
- Netlify
- GitHub Pages
- Any cheap static file host

Local test: double-click `Start-Web.bat` → `http://localhost:8080/...`

> The desktop `.exe` uses `file://`, which Google OAuth does not allow. Use the **browser / hosted** app for Drive sync.

### 2) Create a Google OAuth Client ID

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project (or pick one)
3. Enable **Google Drive API**
4. Configure **OAuth consent screen** (External is fine for testing; add test users)
5. Create credentials → **OAuth client ID** → type **Web application**
6. Under **Authorized JavaScript origins**, add:
   - `http://localhost:8080` (local testing)
   - `https://your-hosted-domain.com` (production)
7. Copy the **Client ID** (looks like `123456789-abc.apps.googleusercontent.com`)

Scopes used by the app (requested at connect time):

- `drive.file` — only files this app creates/opens
- `userinfo.email` — show who is connected

### 3) Paste the Client ID in the app

1. Open **Account** in the toolbar
2. Paste the Client ID → **Save Client ID**
3. Click **Connect Google Drive**
4. Open a PDF → **Save current PDF to Drive**

Optional: check **Auto-save to Drive after edits**.

You can also bake the Client ID into a tiny config file so every user does not paste it:

```html
<script>
  window.__PDF_EDITOR_CONFIG = {
    googleClientId: "YOUR_CLIENT_ID.apps.googleusercontent.com"
  };
</script>
```

Put that script tag in `chrome_like_offline_pdf_editor.html` **before** the app module loads.

## Sharing with other people

1. Give them the hosted URL
2. They sign in with **their** Google account
3. Their PDFs stay in **their** Drive — not yours

You never manage user accounts or a file database.

## Privacy note

Files live in Google Drive under each user’s account. The app only accesses files it creates (`drive.file`). For stronger privacy later, you can add client-side encryption before upload.
