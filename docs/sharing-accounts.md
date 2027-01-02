# Sharing and Cloudflare accounts: who needs what

**Short answer.** A friend does not need a Cloudflare account to receive and work on what you share. They only need one to share things of their own or to have their own online copy, and then it is their account, not yours.

## What lives where
| Piece | What it holds | Whose account | Can the account owner read it? |
|---|---|---|---|
| Sharing relay (`relay/cloudflare`) | Encrypted copies of a shared workspace, plus live-edit messages. One Durable Object per workspace. | Whoever deployed it (the host) | No. The workspace key travels only after the `#` in the invite link, which is never sent to a server. The relay sees random-looking text and file sizes. |
| Online copy (`relay/kula-mcp`) | A person's own vault backup, for Claude and other devices | That person | It is their own account. Nothing goes to Rohan's. |

Nothing from a friend's computer reaches Rohan's Cloudflare unless the friend shares a workspace that lives on Rohan's relay, and then only that workspace, encrypted.

## The password problem, fixed
The relay has one password (`RELAY_TOKEN`). Invites used to carry it, so anyone you invited held a password that opened every workspace on your relay and could create new ones. Now an invite carries a token made from the password and that one workspace id (`deriveWorkspaceToken`). The relay accepts it for that workspace only. The password stays on the host's machine. Old invites that carry the password still work.

## Flows
**Friend, joining (no account):** install Kula, open the invite link (or Home, Join, paste it). Done. Live editing and files work through the host's relay.

**Friend, sharing back or wanting their own backup (free account):** Settings, Sync & devices, Online copy, **Set up with Cloudflare**. One press opens Cloudflare's token page with the permissions filled in; press Create Token and Copy, and Kula does the rest (online copy, sharing relay, password). Cloudflare may ask to switch on R2 storage once, which can ask for a card.

**Host (Rohan):** Share... on a workspace, copy the invite, send it privately.

## Still needs a real second person
Joining by `kula://` link on a Mac, the one-press setup on a brand new Cloudflare account, and a scoped token against the deployed relay. The relay must be redeployed once (Settings, Sync Kit) for scoped tokens to be accepted.
