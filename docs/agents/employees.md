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
Each person **links their own number**, as with WhatsApp Web, and chooses chats and groups. Maadhavan chose this on
2 January 2027 over WhatsApp's official service, which cannot read groups. **WhatsApp does not allow it and may ban the
number.** The person is told so before linking, and `risk` in the registry says it before hiring.

1. The person types their number in the app and gets a code, which they type on their phone. It runs out after 3 minutes.
2. `whatsapp-link/`, a small program that is always running, holds the link. Vercel cannot: a link is one long connection. The
   program reads and has no code that sends. It asks the app which numbers to hold and which chats were chosen.
3. Messages from the last week wait in its memory until the person chooses, for 30 minutes at most. After that, a message
   from any other chat is dropped there. The app keeps the names and numbers of chats, to choose from.
4. It hands chosen messages to `/api/whatsapp/link` (`lib/whatsapp/intake.ts`). The database checks the choice, the release
   and the hiring again in the step that stores them.
5. A chat is read once it has been quiet for 40 seconds, or after 5 minutes. `lib/whatsapp/read.ts` sends up to 25 new messages
   and 8 earlier ones to the AI, with phone numbers, email addresses and the names of people in groups left out.
6. The answer is checked in code. A number or day that is not in the messages is left out. An order must come from the buyer. In
   a group a record is about one person. A drafted reply may repeat only numbers from the chat.
7. The person approves, corrects, or says it is wrong. Nothing is sent, and no stock, price or account changes by itself.
8. If the AI fails, the messages wait. After three tries the person gets them to read in WhatsApp.

**Photos in groups.** A photo the person posts in a chosen group becomes a design. The same photo in five groups is one design.
Replies to it are counted once for each buyer, without AI, and fill the Demand screen.

**When a link ends.** The program tells the app, and the person sees why on the first WhatsApp screen with a way to link again
(`link.trouble` in `GET /api/whatsapp`). After a refusal by WhatsApp nothing retries, and the app allows no new try for 7 days.
Letting the employee go pauses the link. Only "Stop reading" takes it off the phone and deletes what was kept.

Messages are deleted 7 days after they are read, and all at once when the person stops. At most 1,500 messages a day are read
for one shop, which caps the cost.

**Together.** With Sales, a buyer's question shows how many pieces are in the shop. With Production, a karigar's message shows
the work still with them. `lib/whatsapp/known.ts` reads this live and shows it to the person only. Each person sees only what
their role and branch allow.

## To switch it on for one business
1. Apply `20261225200000_whatsapp_part.sql`, then `20270102090000_employees.sql`. **Neither is applied anywhere yet.**
2. Tell the merchant that WhatsApp may ban a linked number, and that chosen chats go to OpenAI, which is asked not to store them.
   Other people in a chosen group have not agreed to anything: the founders have to settle that first. HQ's rule that the group
   digest is not used on real chats without consent (INT-RESEARCH-07) still stands.
3. Set `THREADFLO_WHATSAPP_PART` to the business's id, `THREADFLO_WHATSAPP_KEY` to a key with its own monthly limit, and
   `THREADFLO_WHATSAPP_LINK_SECRET` to a long random word.
4. Run `whatsapp-link/` on a computer that stays on. See its README.
5. The owner hires it, and each person links their number.

## Not built
- A place for `whatsapp-link/` to run all the time. It works on any computer with Node. A rented server costs money, so that waits
  for a founder.
- Opening photos and voice notes that others send. In a one-to-one chat they are listed to open in WhatsApp.
- A question answered in a group stays on Home until the person marks it. In a one-to-one chat it goes by itself.
- Giving out a job, or making a normal sale, in a shop that has recorded no stock. Both need stock in Threadflo first, and today that
  comes from a supplier's bill, a finished job or a return. An approved chat record still stands by itself without it.
- A place of its own for a forwarded bill. Its draft is checked on the Purchase entry screen, reached from the link in the
  reply. A shop that keeps Purchase off still gets that link, but has no tab listing its drafts.
- The hiring page, and the note on a record saying which employee did what.
- It has not been tried with a real number, a real phone or a real AI call.

Tests: `npm run test:employees`, `npm run test:whatsapp-part`, and `npm run test:whatsapp-link` after `npm ci` in that folder.
