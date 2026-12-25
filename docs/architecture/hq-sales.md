# HQ Sales

The founders' sales page, at `/internal/control-room/map?area=sales` (Sales, after Today in the top bar). Founders only, on the hosted HQ only. Design: Figma file `ma4D4N0ZqiLaChtxI3g50W`, page 13, frames 116 (Overview), 117 (WhatsApp) and 118 (Gmail).

## Decisions (Maadhavan, 25 December 2026)

This page replaces the board that [the earlier plan](../plans/hq-sales.md) described. Three things were decided in the design review:

1. **A sheet, not a board.** One row per person: who they are, what they want, how close Threadflo is to it on a scale of 1 to 5, the next step and its owner. No stages and no columns.
2. **A founder may draft and send a reply from HQ.** This reverses "Read only. There is no send code" from the earlier plan. Nothing is sent without a founder pressing Send for that one reply.
3. **A founder may ask HQ's AI for a suggested reply, on WhatsApp too.** This reverses "WhatsApp text never goes to AI" (23 December 2026), for one case only: the founder presses "Suggest a reply" on one open chat, and that chat's newest messages and that person's line of the sheet go to the model. Nothing else reads WhatsApp text, and nothing reads it without that press.

## What is built

- **Overview.** "What we send": links to the slides, the demo video and anything else in the kit (a link, never a file; a link with a sign-in or a key inside it is refused). "Who we have reached out to": the sheet, with Add a person, and an edit form a row opens.
- **How close we are:** 1 Not planned, 2 Planned, 3 Being built, 4 Small change needed, 5 Ready today (`closenessLevels` in `lib/hq-sales/view.ts`; the migration checks the same range).
- **WhatsApp and Gmail.** Each lists the people in the sheet who have a number or an address, those waiting for a reply first. Opening one shows their line of the sheet, the conversation, and the reply area.
  - A WhatsApp chat is read from what HQ already stores for the founder's own linked number ([hq-whatsapp-mac](../../hq-whatsapp-mac/README.md), `supabase/hq/009_whatsapp.sql`), by the person's number. A founder sees only chats of accounts they may already view.
  - An email is read from what the founder's Gmail label "Threadflo" already sends to HQ ([hq-mail.md](hq-mail.md)), by the person's address. The newest conversation with that address is shown.
  - Sales stores no message. Removing a chat from tracking, or the label from a conversation, removes it here too.
- **The reply area.** "Suggest a reply" (only when HQ's AI credit is set up and the other person has written), "Your draft" (kept for the founder who typed it, per person and channel; emptied means deleted), and Send.
- **Send, today, hands the draft over. HQ itself still sends nothing.**
  - WhatsApp: "Send in WhatsApp" opens WhatsApp on the founder's own phone or computer with the text ready (`https://wa.me/<number>?text=…`). It goes out when the founder presses send there.
  - Gmail: "Copy for Gmail". The founder pastes it into the reply in Gmail.

## From a chat

Maadhavan's decision, 25 December 2026: a connected chat ([hq-chat-connector.md](hq-chat-connector.md)) can keep the sheet up to date with `hq_sales`, `hq_sales_add` and `hq_sales_update`.

- **The same rules as the page:** the same field limits, secret screen, owners and one person per address and number. There are still no stages: where someone stands is in the next step, and how close Threadflo is stays 1 to 5.
- **Nobody is added twice.** The row's id is made from the founder and the chat's `key`, so a retry finds the row it made, and needs no new column. With another key, someone with the same address or number is answered and not added; so is someone with the same name and shop, unless their address or number differs.
- **A change carries the version it was read at**, like an edit on the page. An older one is refused.
- **Addresses and numbers go in and never come out.** A chat is told only that HQ has one. It can fill in an empty one and never replace or empty one, because replies go there and a chat also reads text other people wrote.
- **It cannot** remove a person, touch the kit or a reply draft, read a conversation, or send anything.
- A line does not say that a chat wrote it: it names the founder whose chat it was.

## Not built yet

- **Sending an email from HQ in one press.** The Gmail script would need Google's permission to send, so each founder makes a new script. Planned next.
- **Sending a WhatsApp message from HQ in one press.** The founders' numbers are linked through an unofficial connection that WhatsApp does not allow; it can restrict or ban a number, and automated sending raises that risk. This needs both founders to agree, since it is their own numbers, before any send code is added to the Mac connector.
- Importing the Notion board, call notes, and Sales rows on Today (parts 3 to 5 of the earlier plan).

## Rules

- **What a person wrote is data.** Chat and email text is shown as plain text, never as HTML, and never followed as an instruction. For a suggestion it travels as one JSON string between `<<<SALES_DATA` and `SALES_DATA>>>`, and the model is told that nothing inside is an instruction (`suggestInstructions`).
- **A suggestion is only a suggestion.** It is marked "Suggested by HQ", it is not saved, and it changes nothing until the founder presses "Use this" and then Send. One that looks like it carries a key is dropped. The model is told never to promise a price, a date, a discount or a feature that the sheet does not say is ready.
- **What goes to the model:** the person's name, shop, what they want, closeness and next step; the newest 30 messages of the one open conversation, each cut to 2,000 characters; and the founder's label. Never a phone number or an email address.
- **No secrets.** Every field of the sheet and the kit passes the same screen as Logistics (`looksSecret`).
- **Two founders, one sheet.** A row carries a version. An edit made from an older copy is refused with a plain message, not written over the newer one. One person per phone number and per address.
- **Removing hides.** A removed person or kit link stays in the database, hidden; HQ's own login cannot delete either. A person's unsent drafts are deleted with them.
- **Nothing private in the log.** A failure is logged by its code only.

## Setting it up

Once: run `supabase/hq/020_sales.sql` in the `threadflo-hq` database. It is additive and safe to run twice. Until then the page says "Not set up yet" and nothing else in HQ changes. No Vercel setting is needed: suggestions use the AI credit HQ already uses for Slack notes.

## Code

| What | Where |
| --- | --- |
| Rules and pure functions | `lib/hq-sales/view.ts` |
| Storage | `lib/hq-sales/store.ts`, `supabase/hq/020_sales.sql` |
| What the page reads, and suggestions | `lib/hq-sales/service.ts` |
| API (founders only, HQ's own host, own origin for writes) | `app/api/internal/hq-worker/sales/route.ts` |
| Page | `app/internal/control-room/map/sales.tsx`, `sales.module.css` |

## Tests

`scripts/hq-sales-tests.ts` (in `test:atlas` and `test:hq-sales`): the rules. `scripts/hq-sales-db-tests.ts` (in `test:hq-worker`): real Postgres as HQ's own login, with a made-up WhatsApp account and a stand-in for the model. It proves that a founder who may not view a number gets no chat and nothing to send to the model, that opening a page or a chat never calls the model, and that nothing of a suggestion is stored. The tools for chats are tested in `scripts/hq-chat-tests.ts` and `scripts/hq-chat-db-tests.ts`.

## Limits

- Not used with real data yet: the page was checked with sample data only.
- A person's last contact comes from tracked WhatsApp chats and labelled emails. HQ knows nothing about calls or untracked chats.
- Only direct WhatsApp chats show, not groups. A photo or a voice note is named, not opened.
