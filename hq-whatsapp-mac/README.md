# HQ WhatsApp connector for Mac

Links a founder's own WhatsApp number to their Mac and sends [HQ](https://hq.threadflo.in/internal/communication-pilot) the chats they track. **It only reads.** It never sends a message, marks one as read, or shows you as online.

Founders' own numbers only. Never a merchant's.

## Before you link a number

- **You could lose the number.** WhatsApp does not allow unofficial apps and can restrict or ban a number, even for reading. This connector does nothing to hide from WhatsApp, and stops if WhatsApp refuses it. Try it on a spare number first.
- **Your Mac receives every chat.** WhatsApp cannot share only some. Messages from chats you do not track, and all groups and status posts, are dropped in memory: never saved, logged or sent to HQ.
- **The link can do more than this program does.** Anyone who can use your Mac account could use it to read and send as you. Keep the Mac locked and encrypted (FileVault).

## Set up

Needs macOS and Node 22.13 or later.

1. In HQ, open **Communication pilot** and **track your contacts first**. Past messages arrive only once, when you link the phone, and only for contacts tracked by then.
2. On the same page choose **Create connection key**. It is shown once.
3. In this folder:

   ```sh
   npm ci --ignore-scripts
   npm run setup
   ```

   Paste the key, then scan the code from WhatsApp > Settings > Linked devices > Link a device.

It then runs in the background and starts when you log in.

| Command | Does |
|---|---|
| `npm run status` | Says whether it is running |
| `npm run stop` | Stops it. The phone stays linked |
| `npm run setup` | Starts it again, or links again |
| `npm run unlink` | Unlinks the phone and deletes everything on this Mac |

You can always unlink from the phone: WhatsApp > Settings > Linked devices > **Threadflo HQ** > Log out.

## Good to know

- It reads while the Mac is awake and online. WhatsApp should deliver what was missed when it reconnects. **This has not been tested on a real number.**
- HQ Today shows **WhatsApp has stopped updating** if WhatsApp refuses the link, or after a day without a connection.
- A contact tracked later is read from then on. To get their past messages, `npm run unlink` and set up again.
- WhatsApp sometimes hides a contact's number behind an anonymous id. If the number cannot be found, the message is dropped.

## How it keeps things safe

- WhatsApp's login keys, and events waiting for HQ, are encrypted on disk (AES-256-GCM). The key and the HQ connection key are in the macOS Keychain. Other programs running as you could still ask the Keychain for them.
- The connection key opens one account in HQ: read which numbers it tracks, and add events. It cannot read chats back. Creating a new one ends the old one.
- HQ checks every event against the tracked list again.
- Only `whatsapp.mjs` touches the WhatsApp library, and it passes on nothing that can send.
- The library is [Baileys](https://github.com/WhiskeySockets/Baileys), pinned to an exact version with checksums, installed without its install scripts. A copycat package (`lotusbail`) stole WhatsApp logins in 2025, so never swap it for a fork. To update: wait at least a few days after a release, read its changes, run `npm audit signatures` and `npm test`.

## Tests

`npm test` uses made-up numbers, a fake phone and a fake HQ. HQ's side is in `npm run test:communication-pilot` at the repository root. Not covered: a real linked phone, sleep and wake, the Keychain and starting at login.
