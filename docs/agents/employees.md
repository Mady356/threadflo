# AI employees

Maadhavan, 2 January 2027: Threadflo is sold as AI employees. Each is worth buying alone, none needs another (Purchase
included), and several together are worth more than the sum of them. It is a repositioning: the app underneath stays as it is.

**Off for everyone.** Only the first one is built: the **WhatsApp Assistant**. The rest wait for the line-up he approves.

## The base every employee uses
- `lib/employees/registry.ts`: each employee, what it does, what it never does, and its jobs. `jobs` must work in a shop
  that hired nobody else. What it gains from other areas goes in `together`, never in `jobs`. A test holds every entry to this.
- `lib/employees/work.ts`: work in one shape for every employee: waiting, missed (what it could not read or open), and done
  (right, corrected, wrong). One person sees only their own.
- `lib/employees/server.ts` and `/api/employees`: the team, and hiring. Only an owner or admin hires or lets go. Letting one go
  stops new work at once and keeps what it already made.
- `business_employees`: who a business has hired. Nothing here takes money.

To add one: an entry in the registry, a function that gives its `Work`, its release switch in `server.ts`, and a test that runs
it with every other area off.

## The WhatsApp Assistant
It uses **WhatsApp's official service on the shop's own WhatsApp Business number** (Meta calls it Coexistence). The shop keeps
the app on its phone. Groups are not passed on by WhatsApp, so they are not read. Unofficial linking is not used.

1. Meta sends each message to the existing signed webhook. `lib/whatsapp/intake.ts` hands it to one database function.
2. From a chat nobody chose, only the name and number are kept, so the person can choose it. Its words are never stored.
   The choosing person's role, the shop's release and the hiring are all checked in the same step.
3. A chat is read once it has been quiet for 40 seconds, or after 5 minutes. `lib/whatsapp/read.ts` sends up to 25 new messages
   and 8 earlier ones to the AI, with phone numbers and email addresses hidden.
4. The answer is checked in code. A number or day that is not in the messages is left out. An order must come from the buyer. A
   drafted reply may repeat only numbers from the chat. A photo or voice note it cannot open is shown, not skipped.
5. The person approves, corrects, or says it is wrong. Nothing is sent, and no stock, price or account changes by itself.
6. If the AI fails, the messages wait. After three tries the person gets them to read in WhatsApp.

Messages are deleted 7 days after they are read, and all at once when the person stops. At most 1,500 messages a day are read
for one shop, which caps the cost.

**Together.** With Sales, a buyer's question shows how many pieces are in the shop. With Production, a karigar's message shows
the work still with them. `lib/whatsapp/known.ts` reads this live and shows it to the person only. Each person sees only what
their role and branch allow.

## To switch it on for one business
1. Apply `20261225200000_whatsapp_part.sql`, then `20270102090000_employees.sql`. **Neither is applied anywhere yet.**
2. Get the merchant's agreement: messages from chosen chats go to OpenAI, which is asked not to store them.
3. Set `THREADFLO_WHATSAPP_PART` to the business's id and `THREADFLO_WHATSAPP_KEY` to a key with its own monthly limit.
4. The number's Meta id goes in `whatsapp_links.sender_id`.
5. The owner hires it.

## Not built
- **Connecting a number in the app.** Meta must first approve Threadflo as a Tech Provider. Then its sign-up window goes behind
  "Link my number".
- Reading chats from before the number was connected.
- Opening photos and voice notes from chats. Bills forwarded to Threadflo's own number are separate: `docs/communications/forward-bills.md`.
- A place of its own for a forwarded bill. Its draft is checked on the Purchase entry screen, reached from the link in the
  reply. A shop that keeps Purchase off still gets that link, but has no tab listing its drafts.
- Giving out a job, or making a normal sale, in a shop that has recorded no stock. Both need stock in Threadflo first, and today that
  comes from a supplier's bill, a finished job or a return. An approved chat record still stands by itself without it.
- The hiring page, and the note on a record saying which employee did what.
- It has not been tried with a real number, a real phone or a real AI call.

Tests: `npm run test:employees` and `npm run test:whatsapp-part`.
