# Pilots in HQ

One page in HQ shows how each shop in the pilot is doing: what works, what does not, what people find hard, and from that what is worth improving. It is at `/internal/control-room/map?area=pilots` (Map → Pilots). Founders only. Asked for by Maadhavan on 1 January 2027; drawn first in Figma (file `ma4D4N0ZqiLaChtxI3g50W`, page 13, frames 125 to 130: 125 the page, 126 one problem open, 127 what the app sends, 128 Shops and link, 129 Add a shop, 130 every other state).

Status: **built and tested with invented shops only.** Nothing here has run against the real merchant database, no key exists, and the timer has never fired. See "Switching it on".

## How it works

HQ refuses to connect to a merchant database, and holds no login to the app. So the app sends, and HQ only receives.

```
HQ, Shops and link ─► the founders list each shop: a name, its business ID, the day the pilot started, the day the shop agreed

merchant app, once an hour (Vercel's timer calls /api/pilot-health/send)
     │  POST https://hq.threadflo.in/api/internal/hq-pilots/report   Bearer tfpl_… (one key)
     ▼
  1. shops: "which businesses are in the pilot?"   HQ answers with business IDs and nothing else
  2. the app counts the last seven India days for those businesses only
  3. snapshot: the counts ─► threadflo_hq.pilot_counts (one row, replaced each time)
     or failed: one short code that says why nothing could be read
```

- **The app** (`lib/pilot-health/send.ts`, `app/api/pilot-health/send/route.ts`) does nothing until `THREADFLO_HQ_PILOT_KEY` is set. It reads through one database function, `public.pilot_pulse_rows`, one kind of record per call, four calls at a time. The function only reads, and only the server's own login may call it. Its text is generated from Pilot Pulse's statements ([pilot-pulse.md](../agents/pilot-pulse.md)) by `lib/pilot-health/rows-sql.ts`, so the two cannot drift apart.
- **HQ** (`lib/hq-pilots/store.ts`, `supabase/hq/025_pilots.sql`) checks the key before it reads the body, checks everything it is sent again (`receive` in `lib/hq-pilots/rules.ts`), and drops any business that is not on its own list. It never calls the app.
- **The page** (`app/internal/control-room/map/pilots.tsx`, rules in `lib/hq-pilots/rules.ts`) is worked out from the stored counts each time it is opened. The sums are Pilot Pulse's.

## What is sent, and what never is

Sent: a business ID, an India day, short codes and numbers. "4 print jobs failed on 19 December, reason `printer_offline`."

Never sent: a name of a shop, a customer, a supplier or a member of staff; a phone number or an email; a price, a bill or an item; a message; what someone wrote under Need help?. A code that is not a short code (`^[a-z0-9][a-z0-9_.:-]{0,47}$`) leaves the app as `other`. A column a statement does not declare is dropped. HQ refuses a snapshot that holds anything else.

- **The shop's name on the page** is the one a founder typed in HQ. The app never sends a name.
- **Sign-ins are not read.** That statement reads the sign-in table, which the server's login may not read, and widening that is a separate decision. So the page cannot say who has never signed in. HQ refuses sign-ins even if they are sent.
- **A shop in the pilot cannot be added without the day it agreed** that Threadflo may see these counts. Our own test business needs no such day, and is left out of Worth improving.
- **A kind of record that could not be read is shown as not read**, never as zero. The page says how many, and Shops and link says which.

## What HQ keeps

- `pilot_shops`: the list. A shop taken off the page is hidden, with who did it and when.
- `pilot_link`: the key's SHA-256, when the app last asked and last reported, and the code of the last failure.
- `pilot_counts`: one row with the latest counts. Each report replaces it, so HQ holds seven days and no history.
- `pilot_problems`: for each problem, which business, when it was first and last seen. This is how the page says "First seen". A problem gone for more than two days and back again counts as new. Rows are deleted after 30 days.

Taking a shop off the page deletes its counts and its problems. HQ's own login cannot delete a shop's row or change who added it.

## The key

Made on the page, under **Shops and link**. It is shown once. HQ keeps only what it needs to recognise it, and making a new key ends the old one. The key lets the app ask for the list of business IDs and hand in counts. It reads nothing else back.

It goes in the merchant app's Vercel settings, under Production, as `THREADFLO_HQ_PILOT_KEY`. Never in HQ, Slack, a chat or a commit.

## What the page shows

- **A tile per shop**: the day of the pilot, when it was last active, and three columns. Working, Not working, Finding it hard. "Gone quiet" means nothing was recorded for three days. A try that found Tally closed is named under the columns and not counted as a failure.
- **Worth improving**: one card for every problem at a shop in the pilot. Most shops first, then what is failing before what is hard, then the larger number. Lines join each card to the shops it comes from.
- **One problem, opened**: this week's numbers, first seen, last failed, last worked, what failed by reason, the other shops with the same problem, and the map item it belongs to, where work can be started.
- **Shops and link**: whether counts are arriving, the times, the key, the shops, and what could not be read.

Three hours without counts shows as late. "ID not found" means the app's database has no business with that ID.

## Switching it on

Each step is a founder's. None has been done.

1. Run `supabase/hq/025_pilots.sql` once in the `threadflo-hq` database. Until then the page says "Not set up yet" and the app's calls answer 503.
2. Apply `supabase/migrations/20270101200000_pilot_pulse_rows.sql` to the merchant database. It adds one function and no table. Until then the page says the counting function is missing.
3. Merge. That rebuilds HQ, and the Pilots tab appears.
4. On the page, make a key. Put it in the merchant app's Vercel settings as `THREADFLO_HQ_PILOT_KEY` (Production). `CRON_SECRET` must be set there too: without it the timer is turned away.
5. Release the merchant app. The hourly timer in `vercel.json` starts with that release.
6. Add each shop: its name, its business ID (table `businesses`, column `id`), the day the pilot started and the day the shop agreed.

**Cost.** The timer calls the app 24 times a day. Without the key each call ends at once. With it, a call is one question to HQ and 34 short reads of the database, then one report. To change how often, change `7 * * * *` in `vercel.json`. To stop it, take the key out of the settings.

## Limits

- Not run on real data. The tests use a throwaway Postgres with the real migrations and invented records.
- Each read is one database call under the server login's time limit, about 8 seconds when checked on 1 January 2027. A slower read shows as not read. The statements count every business in the window and then keep the listed ones, which is fine for a few shops and will need the list inside the statements later.
- A failure can show up to an hour late.
- Up to 40 shops.
- Nothing is posted to Slack. HQ says on the page when counts stop.
- What counts as a problem is Pilot Pulse's own threshold, not calibrated on a real shop.
- In the design preview on a developer's computer the page shows three invented shops and says "Sample data". Hosted HQ never shows them.

## Tests

- `scripts/hq-pilots-tests.ts` (in `test:atlas`): the rules, on invented counts.
- `scripts/hq-pilots-db-tests.ts` (in `test:hq-worker`): storage, on real Postgres as HQ's own login.
- `scripts/pilot-health-tests.ts` (in the fast checks): the app's side. The function's text is what the generator writes, what is sent and what is not, the timer, and which addresses are open.
- `scripts/hq-agents/pilot-pulse-sql-db.test.ts` (`npm run -s test:agents:pilot-pulse:db`): the function on the real migration chain, as the server's login, against the statements it wraps.
