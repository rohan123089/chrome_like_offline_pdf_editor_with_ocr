# Runtime Integration Guide

This app now supports live backend integration without code edits.

## Configure in-app

Open **Account** panel and set:

- `cloudApiBaseUrl` - base URL for project sync API
- `conversionApiUrl` - endpoint for DOCX/XLS conversion uploads
- `authApiUrl` - base URL for auth endpoints
- `authToken` - optional bearer token

Click **Save Runtime Config**.

## Configure via global injection

Before loading `js/app.js`, set:

```html
<script>
window.__PDF_EDITOR_CONFIG = {
  cloudApiBaseUrl: "https://api.example.com",
  conversionApiUrl: "https://api.example.com/convert",
  authApiUrl: "https://api.example.com/auth",
  authToken: "token-if-needed"
};
</script>
```

## Expected endpoints

- `POST {authApiUrl}/email-login` with `{ email }`
- `POST {authApiUrl}/google-login` with `{ idToken }`
- `POST {cloudApiBaseUrl}/projects` with project JSON body
- `POST {conversionApiUrl}` multipart form:
  - `file` (DOCX/XLS file)
  - `target` (e.g. `pdf`)
