# WhatsApp link test

A test, not a product. It answers whether one person's WhatsApp can be linked by typing a code on their phone, and read
with photos and voice notes, while keeping only the chats they choose. Plan and pass marks: the project doc
"WhatsApp link test on Advik's number" (`product/whatsapp-link-test-plan-20261225.md`). This is step 1, on a Mac.

It is separate from the merchant app and from HQ's connector (`hq-whatsapp-mac`). It borrows three files from that
connector: the encrypted folder, the list of chats, and the filter that drops chats nobody chose. It sends nothing to
HQ, to Threadflo's servers or to any AI. It has no code that can send a WhatsApp message.

## Before anyone runs it
- Linking this way is against WhatsApp's terms. WhatsApp can restrict or ban the number, even for reading.
- Run it on the number owner's own Mac. Their chat list and chosen chats stay on that Mac, encrypted.
- If the phone shows any warning from WhatsApp, stop: `npm run unlink`, and tell the founders.

## Run it
Needs Node 22.13 or newer.

```
cd whatsapp-link-lab
npm install
npm run link
```

1. Type `yes`, then the WhatsApp number with its country code.
2. On the phone: WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead. Type the code shown.
3. A page opens on the Mac. Tick the chats to test and press "Keep these chats". Everything else is dropped.
4. Leave the window open. It reads for as long as it runs. Ctrl-C stops it; `npm start` carries on later.

## What to do for the test
| Question | How |
|---|---|
| Does linking by code work, 3 times out of 3? | After the first link, remove "Threadflo test" under Linked devices on the phone, then `npm run link` again. Twice. |
| Do photos and voice notes arrive? | Have about 50 photos and 30 voice notes pass through chosen chats. |
| Are unchosen chats dropped? | In a chat that was NOT chosen, send a made-up word, for example `zebracrossing42`. Then `npm run check -- zebracrossing42`. Every line should say "no". |
| How much of the past arrives? | Nothing to do. The report shows it per chat. |

`npm run report` prints counts and times only, with no names, numbers or words. Paste that into the project.

`npm run unlink` removes the link and everything the test kept. Run the report first.

## What it keeps, and where
`~/Library/Application Support/Threadflo WhatsApp link test/`, encrypted with a key in the macOS Keychain:
- `login/`: WhatsApp's keys for this link. Emptied when the link ends.
- `kept/`: the list of chats (names and numbers, to choose from), messages from chosen chats, their photos and voice
  notes up to 20 MB each, and counts.
- `test.log`: states and counts only.

Photos and voice notes older than a few weeks are often no longer on WhatsApp's servers. The test counts those and
does not ask the phone to upload them again.

## Not here yet
Running on a server, noticing a dropped link within minutes, Windows, transcription and reading. Those are steps 2 and 3
of the plan.

## Tests
`npm test`, with made-up numbers and messages and no network.
