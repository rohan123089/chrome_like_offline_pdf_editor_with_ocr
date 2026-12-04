# Online copy: clean-install checklist

For Rohan. About 15 minutes. This proves the online copy sets up on a brand-new Kula with no retry, keeps the right folders off, and that Claude can see it. **Do not paste your passphrase, recovery key or Cloudflare token anywhere** (not here, not in chat, not in a note). Type them into Kula only.

## Before you start
- [ ] Close Kula. Use the packaged app (`Open Kula.bat`), not a dev run.
- [ ] Use a fresh profile so nothing is left over. In PowerShell:
  ```powershell
  Rename-Item "$env:APPDATA\Kula" "Kula-before-clean-test"
  ```
  (To go back afterwards: close Kula, delete the new `Kula` folder, rename the old one back.)
- [ ] A Cloudflare account with R2 turned on (dash.cloudflare.com, then R2; the first 10 GB are free).
- [ ] A Cloudflare API token from the "Edit Cloudflare Workers" template, plus Account, Workers R2 Storage, Edit, with Account Resources set to your account.
- [ ] Optional but best: delete the test Worker, its KV namespace and the `kula-files` bucket in Cloudflare first, so setup starts from nothing. Then run setup once more without deleting anything, to check the retry.

## Set up
- [ ] Open Kula, then Settings, then **Online copy**. Press the setup button.
- [ ] Paste the token. Leave the passphrase blank (Kula makes a strong one) or type one of 16+ characters.
- [ ] Setup finishes without the words "didn't say its id". If it stops with an error, copy the error text only (never the token) into `Kula-Today`.
- [ ] Write down the passphrase and recovery key somewhere only you can read (password manager). Kula shows them once.
- [ ] Run setup a second time (same token). It should reuse the storage that exists: no second KV namespace or bucket appears in Cloudflare.

## Folders
- [ ] Settings, Online copy, **Folders**. Under **Keep these folders off the online copy**, `Personal Documents` and `Records` are switched on if you have them.
- [ ] Switch on **Back up** and **Claude can read** for one or two ordinary folders. Press **Back up now** and wait for it to finish.
- [ ] Switch a folder on in the "keep off" list that is already online. Kula shows how many items are online and asks before removing them. After you say yes, the folder's online copy is gone and the files on this computer are untouched.
- [ ] If Overview says your online copy "can't enforce this on its own", press setup again to update it.

## Connect Claude
- [ ] Settings, Online copy, **Connect Claude**: copy the address. In Claude, Settings, Connectors, Add custom connector, paste it, and sign in with your passphrase.
- [ ] Ask Claude: "Run kula_status." It shows note and PDF counts that match what you backed up, and a recent "last push".
- [ ] Ask Claude to search for a word you know is in a note. You get the note.
- [ ] Ask Claude to find something that lives in `Personal Documents` or `Records`. It finds nothing.
- [ ] Ask Claude to propose a small edit to an ordinary note. It appears under Suggestions in Settings. Apply it.
- [ ] Open that note's History: the entry says it came from `claude-cloud`. Press Undo; the note is back as it was.
- [ ] Ask Claude to propose an edit to a note in `Records`. It is refused.

## Record the result
Add one line to the plan's Log: date, "clean install", pass or fail, and what failed. No secrets in it.
