# Your account: sign in with Cloudflare

The person's own Cloudflare account is their Kula account. There is no Kula server. Sign in on the first computer, choose a Kula password,
then sign in on each other device and type that password once.

## What happens
1. Cloudflare's page opens in the browser (OAuth 2 with PKCE; `electron/cloudVault/cfSignIn.cjs`, `CloudflareSignIn.kt`). Kula holds the pass in memory while connecting, then revokes it.
2. **New person:** Kula builds the online copy through Cloudflare's API (`deployDirect.cjs`). No Node.js or terminal needed. R2 storage has to be switched on once in Cloudflare; it may ask for a card.
3. **Already have an online copy:** it is connected as it is. Nothing is rebuilt.
4. A locked note goes into a key-value store called `KULA_ACCOUNT` (`account.cjs`). It holds the pairing text, locked with the Kula password, so neither Cloudflare nor someone who gets into the Cloudflare account can open the files with it.
5. **Another device:** reads that note and unlocks it. A phone can join but can't make the first set-up.

Forgot the Kula password? Sign in on a device that is already connected and choose a new one.

## Notes sync
Once connected, `.md` notes in the backed-up folders (all folders if none were picked) stay the same on every device: `notesTrack` in `cardSync.cjs`, `runNotes` in `CardSync.kt`.
- They use their own ledgers, so an older app that only knows cards is unaffected.
- The computer's folder choice travels along and phones follow it. Turning a folder off stops the syncing and deletes nothing.
- Left out: PDFs, photos, notes over 3 MB, notes not in any folder, folders with `.kula-private`, folders kept off the online copy, old AI-tool backups. A phone doesn't read custom `.kulaignore` rules.
- Files go to R2, so this doesn't use the daily limit on database rows that the searchable copy uses.
- Computer: a few seconds after a change, and every 5 minutes. Phone: when open, when told, and about every 15 minutes in the background.
- Instant word between devices needs the live-editing relay. Without it, the timers above apply.

## Switching sign-in on (once, by whoever publishes Kula)
Until this is done the button is hidden and "Use a token" does the same job on a computer.
1. Cloudflare dashboard, **Manage account**, **OAuth clients**, **Create client**.
2. Response type: Code. Grant type: Authorization Code. Token authentication method: None (PKCE). Redirect URL, exactly: `http://127.0.0.1:47821/kula`
3. Scopes: Account Settings Read, Workers Scripts Write, Workers KV Storage Read and Write, Workers R2 Storage Write. Check the names against `scopes` in `signin.json` and `SCOPES` in `CloudflareSignIn.kt`.
4. Put the client ID (not a secret) in `electron/cloudVault/signin.json` and `CLIENT_ID` in `CloudflareSignIn.kt`.
5. It works for your own account now. For everyone else, make it **Public**: that needs a logo, a website address, and a DNS record on that website's domain. Cloudflare doesn't allow undoing it.

## Not tried yet
Real Cloudflare sign-in and set-up, a real phone, and Syncthing running at the same time. After changing `relay/kula-mcp/src`, run `node scripts/bundle-online-copy.cjs`.
