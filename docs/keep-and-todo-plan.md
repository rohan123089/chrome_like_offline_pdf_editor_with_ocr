# Keep and To-do (one set of notes, three ways to look at them)

Decided 2026-12-02/03: Keep and the to-do list are one thing. Everything is a small `.md` file in the vault, so it works without AI, syncs like any note, and Claude can read it. Google Calendar stays the calendar.

## What exists now
- **To-do list (desktop), built 2026-12-03.** Command palette: "Open to-do list". Finds every `- [ ]` line in notes Kula can reach (including `Inbox/`), groups them Overdue / Today / Next 7 days / Later / No day yet. Tick, change the day, or add one (new ones become Inbox notes). Ticking and re-dating go through the same journaled note editor Claude uses, so they show in History and can be undone. Code: `js/todo/todoModel.js`, `js/todo/todoPanel.js`, `electron/todoHost.cjs`, test `tests/todo-model-tests.mjs`.
- **Task line format** (works with the Obsidian Tasks plugin): `- [ ] Email Dr. Sackett 📅 2026-12-05 ⏫ #research`. Done: `- [x] ... ✅ 2026-12-03`. Also reads `[due:: date]` and `⏳ date`.
- **Quick capture to `Inbox/`** (C1/C2, already in the app).

## Still to build
1. **Keep wall (desktop + phone):** cards for notes, checklists, photos, links, voice, files. Pin, label, search.
2. **Phone capture (C3):** the + sheet in the mockup. Creates Inbox files only, never edits existing ones, so sync can't conflict.
3. **Phone to-do list:** same format and rules as desktop.
4. **Dated to-dos to Google Calendar:** only items you mark. Own "Kula" calendar, IDs on both sides, first few go through Approvals.

## Capture file format for the new kinds
Same frontmatter as the Inbox spec in `Projects/Capture.md`. New `kind` values and fields:

| kind | extra frontmatter | body / attachment |
|---|---|---|
| `link` | `url`, `title`, `description`, `site`, `image` (path to a saved copy of the preview picture) | the "why keep this" line |
| `photo` | `image` | caption; picture in `Inbox/_attachments/<id>/` |
| `file` | `file`, `size`, `mime` | file in `Inbox/_attachments/<id>/` |
| `voice` | `audio`, `duration` | transcript once done |
| `list` | none | `- [ ]` lines |
| `note` | none | text |

Common optional fields: `pinned: true`, `labels: [Ideas, School]`, `color`.

- **Link preview:** fetched once, when the link is saved (title, description, picture). Stored in the file, so the card shows offline and never re-fetches.
- **Attachments load only when opened**, so the wall stays fast.
- **One file per capture, new files only from the phone.** Ticking a list item or pinning edits that one file on whichever device you are on.

---
# Added 2026-12-03 (second pass)

## Look
- **One paper for every card.** Same warm white, same corners, same soft shadow. Color is a 4 px stripe on the left edge, chosen by the person (same six colors as Keep). No tape, tilt, texture, ruled lines or folded corners. Crisp text and small previews come first; the "paper" feel is the warm tone, the soft lift on hover/press, and a very faint grain on the desk behind the cards only.
- The other boards (Library, Notes, PDF, Sync) still use the older flat look and get the same paper after the Keep look is approved.

## Keep wall: any note page can be on it
- A note joins the wall by adding `keep: true` to its frontmatter (menu item "Show on Keep"). Optional `labels`, `color`, `pinned`.
- The wall is a view of those files, not a copy. A "Linked page" card shows the title, the first lines and its path, and changes as the note changes. Tick a box on the card and the box is ticked in the note.
- **Small previews** (PDF page 1, photo, first lines of a note, link picture) are made once, stored as small images in `.kula/thumbs/`, and shared with the phone, so the wall loads fast and works offline. Full files load only when opened.

## To-do on the desktop
- **Pull-down shade** from the top of the window: `Ctrl+J` opens it over whatever is open, `Esc` closes it. It is the existing to-do list in a drawer, not a second list.
- **Add from anywhere:** one global shortcut (`Ctrl+Alt+Space`) opens a small add box over any app, even when Kula is closed (Electron global shortcut plus tray icon; the box writes a task capture into `Inbox/`). Highlighted text in the other app is added as the source. Day words (fri, dec 12) and `#name` are read as you type.
- **Breaking it into pieces:** each to-do belongs to the note it was written in. The "Where it lives" list on the left groups by folder/note (or `#tag`), so Boards, Kula, Clinic, SDOY, Life each get their own view. A to-do can have steps: indented `- [ ]` lines under it, shown as "1 of 3".
- **Very long lists:** the default view shows only Overdue and Today (7 rows, then "Show more"). Next 7 days, Later and No day yet are folded rows with a count. Star up to 3 for today. `/` filters by words. The list loads in pages, so 500+ items stay quick. (Current build lists the first 500 unticked items; paging is still to do.)
- Keys: arrows move, Space ticks, D changes the day, S stars, O opens the note.

## Inbox on the desktop (built; see js/inbox/, updated 2026-12-11)
- Inbox = the files in `Inbox/`. Left: the list, filtered by where it came from (phone, web clipper, voice, email). Middle: the capture as it was saved, with your "why I kept it" line. Right: where it goes, one key each: Keep it, Add to a note, Make to-dos, File in a folder, Throw away (30 days in Trash).
- Claude may suggest a place for each. Suggestions go through Approvals; nothing moves until the person accepts. "Suggest places" for the rest, or sort by hand.

## What to reuse from Shelf
Taken from the Shelf notes in the vault, not yet checked against the code in `C:\Projects\Shelf`:
- **Share target:** sharing a link, photo or file from any Android app opens "Keep something" with it filled in.
- **One place for network calls** (`Net.call` idea) for the link preview fetch, logged, so no screen reaches the network by itself.
- **Outbox / Jobs:** capture offline and it is saved on the phone first, then sent when there is signal (Android WorkManager).
- **Camera + OCR** for Scan (Shelf already has this on the phone).
- **Pinned shortcuts and home widgets:** a "Keep something" shortcut on the home screen, a Today to-do widget later.
- **Doorman-style check page:** a "Backup health" screen showing what passed and what did not, instead of silent failures.

## Backing up the phone
- **What:** Documents and Downloads (folders you choose, through Android's folder access), Screenshots, then Camera photos and videos. Each is a switch on the "Back up this phone" screen.
- **How:** copies happen on Wi-Fi while charging. Each file is locked on the phone with the same key setup as the vault, then sent in chunks. A file already copied (same fingerprint) is skipped.
- **Backup, not sync:** deleting something on the phone never deletes the online copy.
- **Photos:** start with new photos from today onward, then older ones in batches so the first run does not take days. Original quality, kept private (not readable by Claude unless a folder is turned on for it).
- **Cost** (Cloudflare R2, checked 2026-12-03): the first 10 GB is free; after that $0.015 per GB per month; no charge for downloading. About 50 GB adds roughly $0.70 a month, 500 GB roughly $7.50, 1 TB about $15 (Cloudflare's own example is $14.85 for 1,000 GB). Chunked uploads stay far under the free 1 million write requests a month. Not yet tested: the free Worker plan's 10 ms CPU limit and request size limits with real photos.
- **Home server later:** the same locked chunks move to the home server; nothing has to be re-done on the phone except pointing it at the new address.

---
# Added 2026-12-03 (third pass): themes, arranging, and notes as the one source

## Look: light and dark, no brown
- The new screens use a neutral light theme (off-white background, white cards) and a neutral dark theme (near-black background, charcoal cards). The warm brown background is gone. One accent (terracotta) is used for buttons and the selected item.
- Colors are named values (`--desk`, `--card`, `--ink`, `--line`, `--accent`, ...) so a screen switches theme by swapping one set. Card stripes (butter, blush, sage, sky, lilac, none) are the same in both.
- Older screens (Library, Notes, PDF reader, Sync) still have the old cream look and get the same two themes next.

## Each page has its own style
- Per page: light / dark / match the device, accent color, background (plain, dots, grid) and card size. Opened from a "Style" button next to the page title.
- "Use on this page" or "Use on all pages".
- Saved in the page's own note, for example `Keep/_wall.md`: `type: keep-page`, `theme`, `accent`, `background`, `size`, `order`. The phone and Claude read the same note, so the style follows you.

## Arranging
- Turn on "Arrange" (switch in Style, or press and hold a card on the phone). Each card shows a grip. Drag to reorder; drop on a label to move it there. Others slide out of the way, and a dashed slot shows where it will land.
- The order is written to the page note (`order: [card ids]`) and a moved card gets its new `labels`. Every change shows in History and can be undone.

## Everything is a note (the rule for all of this)
- A Keep card is one `.md` file: frontmatter for `keep`, `pinned`, `color`, `labels`, `order`, `remind`, and the body with `- [ ]` lines. A to-do is a line in whatever note it was written in. A page's style and order is a note.
- Claude reads and edits these through the same MCP tools as any note: read cards and to-dos, move a card to another label, change color/order, tick or re-date a to-do. Edits are journaled.
- **Calendar:** only items marked "Put on my calendar" go to a separate Google Calendar named "Kula". A to-do with a day (and optionally a time, `[at:: 09:00]`) becomes an all-day or timed event. The event ID is written back into the line (`[cal:: kula-4f9a2c]`) and the note's path goes into the event, so a change on either side updates the other.
- **Approvals first:** the first events, and anything Claude proposes, wait in Approvals with "Add it" and "Skip". Claude cannot delete events. Other calendars are read-only.
- Open choices: whether Kula (the app) or Claude owns the calendar connection (Kula-owned works with Claude away and on the phone); and whether time uses `[at:: 09:00]` or another tag (the Tasks plugin has no time field).

## Fourth pass (Dec 3): lists, share-in, reader, bubble, calendar

Mockup boards: To-do (lists as tabs), Your to-do lists, Shared from another app, Saved page (reader), Capture bubble. Same Kula design file as before.

### To-do lists you can change
- Short term, Long term and Ideas are just the starting three. Add, rename, recolor, reorder, delete.
- Names and order live in one note, `Todo/_lists.md`. Each list has a stable short code, and each to-do keeps `[list:: short]`. Renaming a list changes one line, so no to-do breaks.
- Deleting a list asks where its open to-dos should go. Nothing is dropped.
- Where a new to-do lands is a setting ("It goes into"). A day on it (`📅`) still puts it under Today / Next 7 days inside the list.
- Desktop pull-down shows the same lists above the Projects group.

### Share from other apps into Kula (phone)
- Kula is an Android share target for links, text, images and files. Reuse Shelf's share target and Jobs/Outbox queue so nothing is lost offline.
- The share sheet shows what was found, three switches, an optional "why keep this", and where it goes (default Keep, label chosen).
- What Kula can pull, by source. Only the first row is confirmed; the rest must be tested with real links before we promise anything:
  - Instagram, Facebook, Threads: Meta's oEmbed works without a token for public posts since 2026-06-15, but Instagram no longer returns a thumbnail or author name (removed 2025-11-03). So: embed or link only, plus whatever the share text carries.
  - YouTube, X, TikTok: oEmbed / OpenGraph usually give title, author and thumbnail. Not re-verified yet.
  - Anything else: OpenGraph tags, then reader mode below.
  - Fallback for every source: the text that came with the share (caption, author) and the link. A Keep card is never empty.
- The video file itself is OFF by default. It is large, and saving other people's videos is often against the app's rules. If turned on later, per-source and clearly labeled.
- Subtitles are kept when the source offers them, shown under the card and searchable.
- Result is a normal Keep card (one .md): `source`, `url`, `title`, `author`, `captured`, thumbnail as an attachment.

### Reader mode (Instapaper-style)
- For articles, Kula opens the page in a hidden WebView, runs Readability on the device, and saves clean Markdown plus the images into the vault. Reads offline.
- Original link is always kept; "Open the original page" is one tap.
- Highlights and notes in the reader are saved as Markdown, anchored to the text (same approach as PDF highlights).
- Paywalled or script-only pages may come out thin; the card says so instead of pretending.

### Capture bubble (Android)
- Not the system Bubbles API: it is reserved for people-to-people conversations. Use a floating button drawn over other apps (needs "Display over other apps") held by a foreground service.
- Tap opens: Note, Voice, Photo, Link, Snip. Drag to the bottom to hide; a Quick Settings tile brings it back.
- Link: the panel is a transparent Activity so it can read the clipboard (Android blocks that from a background service). It offers "Link on your clipboard — Keep it".
- Fallbacks that work with no extra permission: Quick Settings tile, home-screen shortcut, share sheet.
- This is the same native power Shelf's plan already needs (overlay, foreground service), so build it once and share it.
- Off by default; one switch in Settings. Battery cost to be measured.

### Decision: Kula owns the calendar connection
- Kula talks to Google Calendar itself, using a dedicated "Kula" calendar. Claude and other tools ask Kula; they do not connect separately.
- Write order: propose → you approve → Kula writes the event and stores its ID in the note (`[cal:: id]`). IDs on both sides, so edits update the same event.
- Kula never deletes events by itself; removing a to-do marks it and asks first.
- Times come from `📅` and an optional `[at:: 09:00]`.

### Order of build (unchanged, with these slotted in)
1. Desktop Inbox + pull-down to-do with the global add shortcut
2. Keep wall (desktop, then phone)
3. Phone capture, share-in, reader, bubble
4. Phone to-do with editable lists
5. Calendar sync
6. Restyle Library / Notes / PDF / Sync to the new themes

## Fifth pass (Dec 3): your Google Keep as the model

Rohan's Google Keep today: whole-card colors (and a few background patterns), draggable tiles with a smooth drop, labels down the side, small link and file previews along the bottom of cards, checklists with a long folded "done" tail (one list has 176 done), and four notes that are really his to-do lists (To do, Long Term TO DO, Future Ideas, App/tool Ideas).

### Look
- Cards are tinted all the way across, one shape for every kind. Color and background are per card (open card → palette).
- Light and dark each have the same eight tints (butter, blush, sage, sky, lilac, teal, rose, plain). Dark ones are muted and neutral, no brown. Backgrounds: plain, dots, grid, waves.
- Link and file previews are a small strip at the bottom of the card, like Keep.
- Frontmatter per card: `color: sky`, `background: waves`, `pinned`, `labels`, `order`.

### Moving cards (the part to copy from Keep)
- Pick up: card lifts (slightly bigger, soft shadow), a dashed gap stays where it was.
- Move: other cards slide aside to make room, quick ease-out (about 200 ms), no jumping.
- Drop: card settles into the gap. Dropping on a label in the rail files it there.
- Order saved in `Keep/_wall.md` for the page, so phone, desktop and Claude agree.
- Nothing like this exists in the app yet. `js/board/*` is the PDF board (columns of pages on an infinite canvas), not a card wall, so the wall needs its own small drag layer. Build it with FLIP-style animation so moves stay smooth with 200+ cards.

### Reminders are the to-do list
- No separate Reminders. The rail item is "To-do" and opens the to-do lists. A reminder set on any card writes a to-do line with a day (`📅`, optional `[at:: 09:00]`).
- A checklist note can be marked as one of your lists (Short term / Long term / Ideas). It is still a page. Ticking in the pull-down ticks it on the wall.

### Import from Google Keep (one time)
- Settings › Bring in notes. Source: Google Takeout. Verified from Google's help page and several open importers: each note comes as an HTML file and a JSON file (the JSON is the one to read), with text, checklist items, color, pinned, archived, trashed, attachments (images, drawings, voice) and labels. Still check against a real export before building the importer.
- Notes → `Keep/<title>.md`. Colors → nearest tint. Labels → `labels:` and the rail. Photos and drawings → saved beside the note. Reminders: Google's export list does not mention them, so expect to re-add days (Kula lists which notes had one if the file shows it). Link previews are not in the export; Kula refetches them from the saved links. Archived → `archived: true`. Trash is left behind.
- Kula guesses which notes are to-do lists from names and checklists, and you confirm each one. "Try 10 notes first" for a dry run.
- Not checked: whether Google offers any ongoing sync for a personal account. Plan on import being one time.

### How this fits the current build
- Current look is `tokens.css`: cream and brown (`--color-bg:#f5ead8`, accent `#c67139`, Caprasimo + Figtree). You said you do not like the brown, so the plan is to add the neutral light and dark palettes as new token sets next to it and let Settings choose. Fonts, radii and motion tokens stay.
- Capture already exists: `js/capture/quickCapture.js` writes `Inbox/*.md`. The Inbox is where Keep cards start, then get sorted onto the wall.
- Notes are plain files in the vault, so the Kula MCP tools Claude already uses (md_read, md_write, md_set_property) can move and recolor cards without anything new.

## Sixth pass (Dec 3): phone storage, what to back up, one place

### One place
- One vault of ordinary files and folders on the computer is the main copy: `Inbox/`, `Keep/`, `Todo/`, school and project folders, `Library/`, `Saved/` (clean web pages and link previews), `Photos/`, `Calendar/`, and `_kula/` (search index and thumbnails, rebuilt when needed).
- Every way in lands in the vault: Google Keep import, phone share-in, camera and photos, voice and quick notes, web clipper, PDFs, calendar through Kula. Nothing is locked inside Kula, so Claude, Obsidian or a backup program can read it.
- Copies: this computer (main), phone (working copy: notes, cards, to-dos, what you open or pin), online copy on your Cloudflare (locked before it leaves), home server later (photos and video).

### What to back up
- Always: everything in the vault, voice notes, saved pages, files shared in, and the phone folders you pick.
- Your choice: photos (new first, older in batches, needs paid space until the home server), videos (one by one or by album), screenshots (off by default).
- Never copied: other apps' own data (Android keeps it private), caches, thumbnails and the search index (rebuilt), Archives, Installers, and code already on GitHub.

### On this phone (storage screen)
- Shows what takes room, with a status per group (backed up, some, not copied, not touched).
- "Free up space" removes only the phone's copy of things that already have a safe copy online. It reopens when tapped. Notes and anything from the last week stay. It never deletes the only copy.
- Backup, not sync: deleting on the phone never deletes the online copy.
- Sizes in the mockup are examples; the real screen measures the phone.
