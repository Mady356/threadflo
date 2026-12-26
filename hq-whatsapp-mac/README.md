# HQ WhatsApp connector for Mac

Links a founder's own WhatsApp number to their Mac and sends [HQ](https://hq.threadflo.in/internal/communication-pilot) the people and groups they choose. **It only reads.** It never sends a message, marks one as read, or shows you as online.

Founders' own numbers only. Never a merchant's.

## Before you link a number

- **You could lose the number.** WhatsApp does not allow unofficial apps and can restrict or ban a number, even for reading. This connector does nothing to hide from WhatsApp, and stops if WhatsApp refuses it. Try it on a spare number first.
- **Your Mac receives every chat.** WhatsApp cannot share only some. Messages from chats and groups you do not choose, and all status posts, are dropped in memory: never saved, logged or sent to HQ. The names and numbers of your chats are kept on this Mac, encrypted, so you can choose from a list.
- **A group is other people's words too.** If you choose one, HQ stores what everyone in it writes, with their names. Choose work groups only, and tell the group. Their numbers never leave this Mac: HQ gets a code instead.
- **The link can do more than this program does.** Anyone who can use your Mac account could use it to read and send as you. Keep the Mac locked and encrypted (FileVault).

## Set up

Needs macOS and Node 22.13 or later.

1. In HQ, open **WhatsApp** from Connections and choose **Create connection key**. It is shown once.
2. In this folder:

   ```sh
   npm ci --ignore-scripts
   npm run setup
   ```

   Paste the key, then scan the code from WhatsApp > Settings > Linked devices > Link a device.
3. A page opens on this Mac with your chats. **Tick the people and groups HQ should read.** Do it then: WhatsApp sends past messages only once, right after linking. They wait in memory until you choose, for up to 30 minutes, and the rest is dropped.

It then runs in the background and starts when you log in.

| Command | Does |
|---|---|
| `npm run pick` | Opens the page again to choose more. HQ's **Choose on your Mac** button does the same |
| `npm run status` | Says whether it is running |
| `npm run stop` | Stops it. The phone stays linked |
| `npm run setup` | Starts it again, or links again |
| `npm run unlink` | Unlinks the phone and deletes everything on this Mac |

You can always unlink from the phone: WhatsApp > Settings > Linked devices > **Threadflo HQ** > Log out.

## Good to know

- It reads while the Mac is awake and online. WhatsApp should deliver what was missed when it reconnects. **This has not been tested on a real number.**
- HQ shows **WhatsApp has stopped updating** on Sales, under WhatsApp, if WhatsApp refuses the link, or after a day without a connection.
- Someone chosen later is read from then on. To get their past messages, `npm run unlink`, create a new key in HQ and set up again.
- **Updating from the first version:** groups and the full list need a fresh link, so do the same.
- To stop reading someone, use HQ: it also deletes what was stored.
- A group shows as waiting for you only when someone mentions you or replies to you, or when you wrote last and nobody answered for three days.
- WhatsApp sometimes hides a contact's number behind an anonymous id. If the number cannot be found, the message is dropped.

## How it keeps things safe

- WhatsApp's login keys, and events waiting for HQ, are encrypted on disk (AES-256-GCM). The key and the HQ connection key are in the macOS Keychain. Other programs running as you could still ask the Keychain for them.
- The connection key opens one account in HQ: read who it tracks, add the people and groups you tick, and add events. It cannot stop, delete or read anything back. Creating a new one ends the old one.
- The page for choosing is served to this Mac only (127.0.0.1). It opens with a link made from the key that ends within two hours, and refuses requests from other websites.
- A group member's code is made from their number and HQ's id for your account, so linking again stores nothing twice. Someone with HQ's database could still test a guessed number against it.
- HQ checks every event against the tracked list again.
- Only `whatsapp.mjs` touches the WhatsApp library, and it passes on nothing that can send.
- The library is [Baileys](https://github.com/WhiskeySockets/Baileys), pinned to an exact version with checksums, installed without its install scripts. A copycat package (`lotusbail`) stole WhatsApp logins in 2025, so never swap it for a fork. To update: wait at least a few days after a release, read its changes, run `npm audit signatures` and `npm test`.

## Tests

`npm test` uses made-up numbers, a fake phone and a fake HQ. HQ's side is in `npm run test:communication-pilot` at the repository root. Not covered: a real linked phone, sleep and wake, the Keychain and starting at login.
