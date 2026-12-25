# WhatsApp link test

A test, not a product. It answers whether one person's WhatsApp can be linked by typing a code on their phone, and read
with photos and voice notes, while keeping only the chats they choose. Plan and pass marks: the project doc
"WhatsApp link test on Advik's number" (`product/whatsapp-link-test-plan-20261225.md`). It runs on a Mac. It should
also run on Windows, but **nobody has run it on Windows yet**.

It is separate from the merchant app and from HQ's connector (`hq-whatsapp-mac`). It borrows three files from that
connector: the encrypted folder, the list of chats, and the filter that drops chats nobody chose. Linking and keeping send nothing
anywhere. Reading, a separate command, sends chosen chats to two outside services (see below). Nothing goes to HQ or
to Threadflo's servers. It has no code that can send a WhatsApp message.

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

## Reading what was kept
This part sends content off the Mac, to two services, for the chosen chats only: messages and photos to Anthropic's
AI to be read, and voice notes to Sarvam to be written down. With a second voice key, the same voice notes also go to
OpenAI, so the two can be compared; it also takes notes longer than 30 seconds. The founders approved this for the test
on 25 Dec 2026. In Sarvam's dashboard, set data retention to 0 days first: until it is set, Sarvam keeps data with no end date.

```
npm run keys      # once: type the AI key and one or two voice keys, hidden. They go in the Keychain
npm run read      # reads up to 400 unread messages. Run again to carry on
npm run view      # a private page: types of message, the records drafted, and Right / Wrong for each
npm run summary   # counts only, safe to paste into the project
```

The reader sorts each message into a type and drafts the records the designs show: a purchase, an order, a job, an
answer, a promise, something asked for. It does nothing with them. Nothing is read or paid for twice. When two
services heard a voice note, the page shows both and asks which heard it right.

## Showing the other founder
```
npm run export
```
makes one encrypted file on the Desktop and prints a passphrase. The file holds the chosen chats, their photos and
voice notes, and what the reader made of them, with people's phone numbers left out. Send the file one way and say the
passphrase another way, never both in one message. The other founder, on a Mac with this folder installed:

```
npm run open -- "/path/to/Threadflo link test 2026-12-26.tflab"
```
It opens in memory only and can be looked at, not changed. Delete the file from both Macs when the test ends.

## Trying it on one exported chat, with nothing linked
A shop can see what Threadflo would make of one chat without linking a number, so there is no risk to it.
On the phone: open the chat > More > Export chat > Include media, and get the .zip onto this computer. Then:

```
npm run try -- "/path/to/WhatsApp Chat with Kiran Fabrics.zip"
```

It asks which sender is you, reads the newest 500 messages, and opens the same page. When you press Ctrl-C it prints
the counts and deletes everything it read. The marks are not kept, so note the counts. PDFs in a chat are listed, not read.

## What it keeps, and where
`~/Library/Application Support/Threadflo WhatsApp link test/` on a Mac, encrypted with a key in the Keychain. On
Windows: `%APPDATA%\Threadflo WhatsApp link test\`, with keys in files only that Windows account can unlock.
- `login/`: WhatsApp's keys for this link. Emptied when the link ends.
- `kept/`: the list of chats (names and numbers, to choose from), messages from chosen chats, their photos and voice
  notes up to 20 MB each, and counts.
- `test.log`: states and counts only.

Photos and voice notes older than a few weeks are often no longer on WhatsApp's servers. The test counts those and
does not ask the phone to upload them again.

## Not here yet
Running on a server, noticing a dropped link within minutes, and a first real run on Windows.

## Tests
`npm test`, with made-up numbers and messages and no network.
