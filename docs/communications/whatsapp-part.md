# The WhatsApp part

What Threadflo makes from the WhatsApp chats a person chooses: records to approve, buyers to answer, promises on their day,
and what was asked for. Built 25 December 2026 from Figma page "90 · Proposed", sections A1 to D1, on Maadhavan's go-ahead.

**Off for everyone.** Nothing fills these screens yet: linking a number and reading chats are still being tested on a
founder's number (`claude/whatsapp-link-lab`). `npm run whatsapp:sample -- out.html` makes one page with every screen on
made-up data.

## Decided by Maadhavan
- Each person links their own number and chooses their chats. The owner cannot read a worker's chats.
- The owner never sees the names of people a worker talks to. Those buyers show as "2 more asked through your staff".
- The owner sees shop totals only, never counts per worker.
- "Not right" opens the record for correcting. A record is made even when something was not said.
- Stopping deletes the chats Threadflo kept. Records already approved stay.

## How it is built
- `lib/whatsapp/model.ts`: the rules, with no database or screen. `look` is what one person sees, `plan` is what one tap changes.
- `lib/whatsapp/server.ts`: loads and stores. Items and chats are read only with the person's own id. From colleagues' chats it
  reads only which design, when, and whether booked. Names, phones and words stay in the database.
- `components/threadflo/whatsapp/`: the screens. `LiveWhatsApp` uses the server, `SampleWhatsApp` made-up data in memory.
- `supabase/migrations/20261225200000_whatsapp_part.sql`: the tables. **Not applied anywhere yet.**

## Finishing an approved record
Approving stays one tap and makes nothing elsewhere. If the shop uses that part and the person's role allows it, Home shows
"To finish" for a week. Tapping it opens the form with what was plainly said filled in:
- **Purchase**: saved as that person's own purchase draft. The total said in chat is only a note; the bill decides it.
- **Sales order**: opens the new-order form. The customer is filled in only when one saved customer has that phone number.
- **Job**: opens a new production order, which is a plan. It has no karigar or rate, so both go in its instructions.

The record's id becomes the new record's id, so it cannot be made twice. A range, "2 dozen" or an unclear date is never
turned into a number; it stays in the note in the words that were approved. No chat text leaves this part. Rules:
`lib/whatsapp/hand-over.ts`. Server: `lib/whatsapp/finish.ts`.

## To switch it on for one business
1. Apply the migration.
2. Set `THREADFLO_WHATSAPP_PART` to that business's id. Several ids are separated by commas. There is no "all" on purpose: each
   merchant has to be told that WhatsApp may ban a linked number.

## Not built
- Typing the code, the first read, "your link has dropped" and "nothing read yet". They wait for the link test.
- The reader that writes the items. It must write to `whatsapp_items` and `whatsapp_asks` with the owner of the chat as `user_id`.
- "Home, with the workshop" and "Open the job" (section A2), which match a message to a job number.

Tests: `npm run test:whatsapp-part`.
