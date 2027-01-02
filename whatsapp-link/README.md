# WhatsApp links

Holds the WhatsApp link of each person who chose to link their number, and hands the app the chats they chose. How it fits
together: `docs/agents/employees.md`. It has never been run with a real number.

- Linking this way is against WhatsApp's terms. WhatsApp can restrict or ban a number, even for reading.
- It has no code that can send a message.
- It talks to WhatsApp and to the app, and to nothing else. It has no way into the database.

## Run it
Needs Node 22.13 or newer, a computer that stays on, and one copy only.

```
cd whatsapp-link
npm ci
npm start
```

| Setting | What it is |
|---|---|
| `THREADFLO_URL` | The app's address, starting with https:// |
| `THREADFLO_WHATSAPP_LINK_SECRET` | The same long random word as in the app's settings |
| `THREADFLO_LINK_KEY` | 32 random bytes in base64url. It encrypts everything kept here. Losing it means everyone links again |
| `THREADFLO_LINK_HOME` | A private folder, outside this repository |

Ctrl-C stops it. Everyone stays linked, and it carries on from there. WhatsApp itself ends a link after about two weeks without it.
Keep the settings in a password manager, never in a file here.

## What it keeps
One folder for each link, encrypted: WhatsApp's login, the names and numbers of chats, and chosen messages until the app has them.
The log holds states and counts only. When someone presses "Stop reading", it unlinks their phone and deletes their folder.

It shares the encrypted folder, the list of chats and the filter with the founders' connector (`hq-whatsapp-mac`).
