# Sync Kit Cloudflare relay

Production relay matching `electron/syncKit/localRelay.cjs` (HTTP meta/blobs/ydocs + WebSocket Yjs fan-out).

## Deploy (preferred: from inside Kula)

**Settings → Sync Kit → Set up Cloudflare**

1. Free account at [dash.cloudflare.com](https://dash.cloudflare.com).
2. My Profile → API Tokens → Create Token → **Edit Cloudflare Workers**.
3. Paste the token into Kula and click **Deploy cloud relay**.
4. Kula runs wrangler, saves the `workers.dev` URL, and new Share… invites use it.

**Or** paste any Sync Kit–compatible HTTPS URL (Fly, Railway, home server, …) in **Or paste any cloud relay URL**.

### CLI (optional)

```bash
cd relay/cloudflare
npm install
npx wrangler login
npx wrangler deploy
# optional shared Bearer token:
npx wrangler secret put RELAY_TOKEN
```

Invites embed the relay URL, so classmates follow whatever host you shared from.

## Contract

- `GET /health` → `{ ok, role: "kula-sync-kit-relay", ws: true }`
- `PUT|GET /v1/workspaces/:id/meta`
- `PUT|GET /v1/workspaces/:id/blobs/:blobId`
- `PUT|GET /v1/workspaces/:id/ydocs/:fileId`
- `WS /v1/workspaces/:id/ydocs/:fileId/ws?token=…` — opaque encrypted JSON messages `{ t, nonceB64, cipherB64 }`
