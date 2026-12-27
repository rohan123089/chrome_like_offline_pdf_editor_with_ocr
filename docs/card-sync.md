# Live card sync (Keep, Inbox, Todo, Read)

Keep, Inbox, Todo and Read stay the same on every paired device through the online copy, next to Syncthing. Whichever
delivers first wins; the other finds nothing to do. PDFs, voice files and the rest of the vault still use Syncthing.

## How fast
- Laptop: a file watcher sends a change about 0.7 s after it is saved, then signals the other devices over the clipboard
  connection (`t: "cards"`, encrypted, says only that something changed). They fetch at once.
- Phone: Satchel does the same for its own writes. The connection is open while Satchel is on screen, the floating bubble
  is on, or the clipboard keyboard is the default keyboard. Otherwise it catches up when opened and every 15 minutes.
- Calm Ports sends the broadcast `com.rohanw.kulasatchel.CARDS_CHANGED` after it writes to the folder.
- Safety net: the laptop also checks every minute. Turning clipboard sync off turns the live signal off too.

## Two devices change the same card
- Different lines: combined (`merge3.cjs`, `Merge3.kt`; same answer on both, checked by `contracts/live-sync.json`).
- Same line: the newer edit stays, the other copy goes to `_Quarantine/sync-conflicts/`.
- Deleted on one side, edited on the other: the edit stays. Plain deletes go to `_Quarantine/sync-deleted/`.
- More than half the cards missing on a device: it stops instead of telling the others to delete. An empty folder is never
  believed; a real clear-out goes through after ten minutes.

## Claude and other agents
- Add, append and replace-a-section inside `Inbox/`, `Todo/` and `Keep/` are applied without asking, with Undo in History,
  if the folder is open to Claude. Deleting, moving, `_` files and every other folder still ask. The laptop applies them,
  so it must be on. `agentEdits: false` in the online copy's config turns this off.
- Changed cards go into the searchable copy right away, from the phone too, but only for folders the laptop opened to
  Claude (that list travels in the sync ledger). This needs the updated online copy: Settings, Online copy, Update.
- Limit: 800 live searchable updates a day per device (Cloudflare's free plan allows about 100,000 written rows a day).

## Tests
`node tests/card-sync-tests.cjs`, `node tests/live-sync-tests.cjs`, `node tests/clip-channel-tests.mjs`, and
`CardSyncTest.kt`. Not covered: a real phone, real Cloudflare, and Syncthing running at the same time.
