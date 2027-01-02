# Agents on a shop's connections

Status: **proposed, built for review, off for everyone.** Asked for by Maadhavan on 1 January 2027: "build all, first design in Figma, keep it switched off until we review each one." The list and the research are in the project note `product/agents-on-connections-20270101.md`. The drawings are in Figma, page "90 · Proposed", group "Agents on connections · proposed" (sections AC0 to AC10). Nothing here is approved scope (INT-AGT-008), nothing is released, and the database update is not applied anywhere.

## What it is

Twenty-seven agents that run on Shopify, Shiprocket, Delhivery, Razorpay, Zoho Books and Meta ads. None has a menu, a name on a screen or a badge. Each adds a line to a screen people already use, only when there is something to say. **They read and tell. None changes anything at a provider**, records a sale, marks anything paid or changes stock.

## Three switches, all off

An agent says something only when all three hold:

1. **Threadflo's own switch.** `THREADFLO_CONNECTION_AGENTS` on the server names the business: `<business id>` for every agent, or `<business id>:key+key` for some. Comma between businesses. There is no word for "everyone". Blank is off. (`lib/connection-agents/release.ts`)
2. **The connection is there.** Each agent lists its home connections in `lib/connection-agents/registry.ts`.
3. **The owner's switch.** An owner or admin opens the connection, then "What Threadflo tells you", then the agent, then "Turn it on". Stored in `connection_agent_switches`.

While nothing is released for a business, its screens ask the server nothing new and the server asks the database nothing new. Eleven agents are about the shop's money (`ownerOnly`): for anyone but an owner or admin they do not exist.

## How it is put together

| Part | Where |
|---|---|
| The list: key, number, name, home, the screens it speaks on, and the words its own page shows | `lib/connection-agents/registry.ts` |
| What an agent may add to a screen (`Line`) and what one of its own pages holds (`View`) | `lib/connection-agents/lines.ts` |
| One file for each agent's code | `lib/server/connection-agents/agents/<key>.ts` |
| Who is asked what; one agent failing hides only itself | `lib/server/connection-agents/index.ts`, `state.ts` |
| Parcels and payments as the providers report them, and how they join an online order | `lib/server/connection-agents/parcels.ts`, `gateway.ts` |
| The readers, whether anything that needs one is on, and the one timer that runs them all | `lib/server/connection-agents/readers/`, `books-reader.ts` |
| What a payment's fee and tax mean | `feesOf` in `lib/server/connection-agents/gateway.ts` |
| What stands at the foot, and how lines about one order or one parcel are put together | `lib/connection-agents/foot.ts`, `once.ts` |
| The three addresses the screens ask | `app/api/connection-agents/` (`route.ts`, `lines/`, `view/`) |
| The screens: the list, one agent's page, an agent's own list or record | `components/threadflo/agents/`, `app/more/integrations/tells/` |
| Where lines can appear on existing screens | `SlotLines`, `TellsRow`, `InvoiceLines` in `components/threadflo/agents/slots.tsx` |
| Tables and functions | `supabase/migrations/20270101090000_connection_agents.sql` |

An agent's file exports `agent: AgentModule` with any of: `count` (the words beside its name in the list), `lines` (one function for each screen it speaks on), `views` (its own pages), `needs` (things that need a person, which "Orders that need you" gathers, each with its rank from `URGENT`) and `file` (a file the shop chose on one of its pages). An agent that is not built yet exports `{}` and says nothing.

**Most urgent first.** `URGENT` in `lib/connection-agents/registry.ts` is the one list: failed deliveries, questioned payments, parcels not moving, parcels that came back, refunds not sent, cash owed, sale not recorded. "Orders that need you" goes by it, and gives each order once, with its most urgent reason, so the kinds on its row add up to its count. The groups on Online orders, under Sent, go by it too, and so does the main button on an order.

**One order, one group.** Under Sent an order stands in one group only, that of its most urgent agent. A heading counts the rows left in its group, and a group left with none is not shown. So "5 with no sale recorded" leaves out the orders listed above it under something more urgent; 3's own list still holds them all. An agent gives every row with its `order`, and the heading without a number (`counted`); `linesFor` does the rest (`oneGroupEach` in `lib/connection-agents/once.ts`). A row that is not about one order, such as 13's "2 cash payouts are late", is left alone.

**Said once.** Several agents can speak of one parcel on an order's page. An agent asks `ctx.says(key)` what another has said there, and leaves it out. Where 10, 11 or 12 gives the reason, the tries or the day, "Where it is" gives only the state ("Could not be delivered"), and 17 gives only what is left, such as the waybill and the last place. An order with several Delhivery parcels is spelled out whole.

**One parcel, one block.** On an order, a block of values about its parcel is marked `parcel`, and `linesFor` makes one block of all of them (`oneParcel` in `once.ts`):

- With "Where it is" (1) there, the rows of 10, 11, 12 and 17 go inside it, after "Sent". A block that gives the state of the same parcel (`of`) takes the place of 1's own one-line row about it. The money rows and "In the books" follow.
- Inside it a row has lost its own heading, so 10 and 12 say what the heading said (`inside`): "Delivery · Could not be delivered" above "Courier says · Customer not available", and "Came back · Reached you 28 Dec, says the courier".
- With 1 off, blocks under the same heading are one.
- One grey note: that of the most urgent agent in the block, else 1's.
- "Refund" (22) is about money, and keeps its own block.

**A bank's question** (21) has no row of its own on Sales Orders while the row of 1 is there, because 1's list holds it. It keeps its row when that list gives the same order a more urgent reason, or a date to answer by would go unseen.

**At the foot: one main button and "Done".** On an online order the main button is what the most urgent agent asks for, or "Open in Shopify" when none asks for anything. On an agent's own page it is the first of `actions`; a page with only `more` ends with "Done" alone. Everything else is a row under "More", the last thing on the page (`lib/connection-agents/foot.ts`).

**"Orders that need you" is a view of Online orders**, at `/sales/orders/online?view=need_you`: the same header, search and rows, and the bottom menu. Its list comes from the agent's view `list`, so nothing changed in how Online orders loads. The search follows the rule of Online orders' own (`lib/server/connection-agents/order-search.ts`).

**Back goes where you came from.** An order opened from Sent, from "Need you" or from one of an agent's own lists goes back there, by Back and by Done (`openedFrom` and `orderBack` in `lib/threadflo/online-orders.ts`). Only those lists are followed.

**Money is written in one of two ways** (`lib/connection-agents/lines.ts`):

| Helper | For | Looks like |
|---|---|---|
| `money` | Every amount, but those below. `shopMoney` is the same for an amount in the shop's own currency | ₹1,498 |
| `bankMoney` | A sum that has to match a bank statement, with all it is made of: 20's payouts, their fees and refunds; 24's bank lines and their page; the payouts on 13's page; the total of a payout file (18); and the words copied to answer a bank (21) | ₹18,412.00 |

Two amounts said to differ are written with `apart`: whole rupees, and both to the paisa only where whole rupees would look the same.

**What was paid out, and what went to the bank,** shows in "Where it is" to an owner or admin only. Anyone else sees where the parcel is.

The screens a line can be added to (`Slot`): `sales_orders`, `online_orders`, `online_order`, `stock_differences`, `items`, `item`, `item_returns`, `jobs`, `invoice`, `supplier`.

## Rules for every agent

- **Read what is stored.** No screen request calls a provider. Readers run on a person's "Read again now" or a timer, store what they read, and the agents read the store.
- **A provider file can build only the requests it lists**, all of them reads (plus sign-in and sign-out where the provider has those). Say the list in the file's first comment. Shiprocket and Delhivery keys could also book parcels; our code is the only guard.
- **Keep nothing a customer could be known by.** No name, phone number, e-mail address, street address or PIN code is stored, logged or shown. Providers send them; readers drop them before anything is saved. A courier's reason for a failed delivery is kept as at most 120 characters with any run of six or more digits removed.
- **The provider's word stays the provider's.** "Delivered", "came back", a risk band, a payout: say "says the courier", "Shiprocket marks…". Never state it as fact, and never act on it. A courier update never posts stock.
- **Never profit, never a forecast, never a purchase draft** (`finance.profit`, `forecast.demand` and `purchase.draft` stay off). Costs and cash only.
- **Never mark anything paid. Never record a sale. Never start a job.** Open the existing screen, ready, and let staff confirm.
- **Every number of days or rupees is a first guess of ours.** Put it in the agent's `settings` so the shop can change it. State the starting value in this file.
- **No "See".** A row that only opens a list or a page has its arrow and no word. A word beside a row says what happens there: Record, Answer, Check in, Look, Check, Add, Write.
- **One name.** An agent's own page is called what its switch is called. Where it shows (`where`) ends the sentence "It shows on …" on its switch page.
- **Plain words.** What a shop owner would say: "failed delivery", not NDR; "came back", not RTO; "cash on delivery", "payout", "weight charge". The word "agent" never reaches a screen.
- **Made-up data only** in tests, fixtures, screenshots and pull requests.
- **Keep the file version.** Where an engine already works from a file the shop has, it still does.

## Tests

| Suite | What it covers |
|---|---|
| `scripts/connection-agents-tests.ts` | the list, Threadflo's own switch, the words for an order |
| `scripts/connection-agents-screens-tests.tsx` | how the screens draw it all: a warning in amber, the foot and "More", the status line, a row with a reason, the "need you" view |
| `scripts/connection-agents-server-tests.mts` | who is asked what; nothing asked while off; owner-only; joins by order number; agent 1 |
| `scripts/connection-agents-db-tests.mts` | the tables and functions on a real Postgres with every migration (needs `initdb` on the PATH and a user that is not root) |
| `scripts/connection-agents-couriers-tests.mts` | agents 10 to 16 and 26, on made-up parcels |
| `scripts/connection-agents-shiprocket-reading-tests.mts` | the Shiprocket reader, its timer, the push, "keep Threadflo signed in" |
| `scripts/connection-agents-shopify-orders-tests.mts` | agents 2, 3 and 5 |
| `scripts/connection-agents-shopify-listings-tests.mts` | agents 4, 6, 7 and 8, and what is asked of Shopify for them |
| `scripts/connection-agents-together-tests.mts` | the real Shiprocket reader and the agents that read its store, in one run |
| `scripts/connection-agents-delhivery-tests.mts` | agents 17 and 18, and the Delhivery reader |
| `scripts/connection-agents-razorpay-tests.mts` | agents 19 to 22, and the Razorpay reader |
| `scripts/connection-agents-zoho-tests.mts` | agents 23 to 25, and the Zoho Books reader |
| `scripts/connection-agents-ads-and-card-tests.mts` | agents 27 and 9: Meta is only read, what counts as sold out, and who may ask for the card inside Shopify |
| `scripts/connection-agents-all-tests.mts` | all parts at once: the one timer, which agent starts which reader, tax inside the fee, an online order's bill, the real Delhivery reader with 10 to 12, and agent 1 with all seven that feed it |
| `scripts/connection-agents-{shiprocket-reading,shopify-orders,shopify-listings,delhivery,razorpay,zoho,ads-and-card}-db-tests.mts` | each later migration, on a real Postgres with every migration applied |
| `scripts/connection-agents-all-db-tests.mts` | the eight migrations in their order, and what is left of each connection when it is ended |
| `scripts/connection-agents-shopify-orders-browser-tests.cjs`, `scripts/shiprocket-flow-browser-tests.cjs` | Record sale, and the Shiprocket screens, in a browser |
| `scripts/connection-agents/fake-db.mts` | a made-up database for agent tests; any other address fails the test, so no test can call a provider |

## What is built

| # | Agent | Key | State |
|---|---|---|---|
| 1 | Orders that need you | `orders-need-you` | Built: the row on Sales, its list as a view of Online orders, and "Where it is" on an order |
| 2 | Orders that can go today | `can-go-today` | Built: [Shopify orders](connection-agents-shopify-orders.md) |
| 3 | Sent, sale not recorded | `sale-not-recorded` | Built: [Shopify orders](connection-agents-shopify-orders.md) |
| 4 | Custom orders to make | `custom-orders` | Built: [Shopify listings](connection-agents-shopify-listings.md). Keeps customer-typed words while an order is unsent: a founder decides |
| 5 | Why stock differs | `stock-reasons` | Built: [Shopify orders](connection-agents-shopify-orders.md) |
| 6 | Not on your website | `not-on-website` | Built: [Shopify listings](connection-agents-shopify-listings.md) |
| 7 | Listing check | `listing-check` | Built: [Shopify listings](connection-agents-shopify-listings.md) |
| 8 | Why pieces come back | `return-reasons` | Built, and silent until Threadflo asks Shopify for `read_returns`: [Shopify listings](connection-agents-shopify-listings.md) |
| 10 | Failed deliveries | `failed-deliveries` | Built: [couriers](connection-agents-couriers.md) |
| 11 | Parcels not moving | `parcels-not-moving` | Built: [couriers](connection-agents-couriers.md) |
| 12 | Parcels that came back | `came-back` | Built: [couriers](connection-agents-couriers.md) |
| 13 | Cash on delivery owed | `cash-owed` | Built: [couriers](connection-agents-couriers.md) |
| 14 | Weight charges | `weight-charges` | Built: [couriers](connection-agents-couriers.md) |
| 15 | Risky orders | `risky-orders` | Built: [couriers](connection-agents-couriers.md) |
| 16 | Wallet running low | `wallet-low` | Built: [couriers](connection-agents-couriers.md) |
| 26 | Sending costs | `sending-costs` | Built: [couriers](connection-agents-couriers.md) |
| 17 | Follow parcels | `follow-parcels` | Built: [Delhivery](connection-agents-delhivery.md) |
| 18 | Payout file, and Weight claim file | `payout-file`, `weight-claim` | Built: [Delhivery](connection-agents-delhivery.md) |
| 19 | Check a payment | `check-payment` | Built: [Razorpay](connection-agents-razorpay.md) |
| 20 | Online payments | `online-payments` | Built: [Razorpay](connection-agents-razorpay.md) |
| 21 | Questioned payments | `questioned-payments` | Built: [Razorpay](connection-agents-razorpay.md) |
| 22 | Refunds not sent | `refunds-not-sent` | Built: [Razorpay](connection-agents-razorpay.md) |
| 23 | Invoices that disagree | `invoices-disagree` | Built: [Zoho Books](connection-agents-zoho.md) |
| 24 | Unexplained bank lines | `bank-lines` | Built: [Zoho Books](connection-agents-zoho.md) |
| 25 | Supplier bills that differ | `supplier-bills` | Built: [Zoho Books](connection-agents-zoho.md) |
| 27 | Adverts for sold-out pieces | `adverts-sold-out` | Built: [adverts and the card](connection-agents-ads-and-card.md) |
| 9 | Inside Shopify | `inside-shopify` | A trial. The address the card asks is built and tested. The card itself and the files for Sidekick are only written, never built or run: [adverts and the card](connection-agents-ads-and-card.md) |

## Reading the connections

One timer, `/api/integrations/couriers/timer`, runs the five readers side by side, at 8 and 38 minutes past each hour. A slow one holds up only itself. None begins another shop after 3 minutes, and nothing is waited for after 4 minutes 40 seconds of the 5 a call may take. What was not reached goes on next time. While the setting is blank it asks the database nothing.

| Reader | Runs while one of these is on | Also read when | Limits in one run |
|---|---|---|---|
| [Shiprocket](connection-agents-shiprocket-reading.md) | 10 to 16, 24, 26 | "Read again now", parcel news | 60 seconds |
| [Delhivery](connection-agents-delhivery.md) | 10 to 12, 17, 18 | "Read again now", connecting | 10 calls, 45 seconds |
| [Razorpay](connection-agents-razorpay.md) | 19 to 22, 24, 26 | "Read again now" | 60 calls, 60 seconds |
| [Zoho Books](connection-agents-zoho.md) | 23 to 25 | "Test connection" | 20 calls, 25 seconds; 200 calls a day. The timer leaves 3 hours between two readings |
| [Meta ads](connection-agents-ads-and-card.md) | 27 | Opening the Meta ads screen | 15 calls. The timer asks only between 6 and 7 in the morning, India time, because yesterday's spend does not change after that |

The first three wait 20 minutes after the last read or try. An agent must also have its own connection: 24 starts the Razorpay reader only while Zoho Books is connected. 1 starts none, because its page promises that it reads nothing new. The list is `readersOf` in `lib/connection-agents/released-on.ts`. Shopify has its own timer, as before.

"In the books" on an order, and the bill in a questioned payment's proof, need the sale recorded from the order (3). "In the books" also needs 23 on, the only one that has invoices read.

Both courier readers let the days in 11 and 13 be counted past each parcel's own reading. For that a reader must set both `last_read_at` and `last_read_summary.parcels.upTo`, and only after its whole list (`readTo` in `parcels.ts`).

## Changes outside the agents' own files

- **`middleware.ts`**: three addresses pass without a sign-in: `/api/integrations/couriers/timer` (the route checks `CRON_SECRET`; it runs all five readers), a POST to `/api/parcel-news/<id>` (the route checks the id and its token), and `/api/shopify-card` (the route checks the token Shopify signs for the card, and answers only while 9 is on).
- **`vercel.json`**: the readers' timer, at 8 and 38 minutes past each hour. While the setting is blank it asks the database nothing.
- **Selling**: a trigger on `sales_visits` ties a confirmed sale to its online order, only while agent 3 is on and only for a draft opened from Record sale. The Sell screen and its server route are unchanged.
- **The Shiprocket screen**: a tick box, "Keep Threadflo signed in" (unticked), and "Parcel news from Shiprocket". Both only once something is released.
- **The Shopify reader** (`lib/integrations/providers/shopify.ts`, `lib/integrations/shopify/`): more questions, asked only while an agent that needs them is on.
- **The Delhivery screen**: "Read again now" and connecting also read the parcels, and disconnecting removes them. A page to type or scan a waybill, `/sales/orders/online/waybill`.
- **The Razorpay screen**: "Read again now" also reads payments, disconnecting removes them, and a page reads again and goes back. Every question to Razorpay, signing in included, now gives up after 20 seconds.
- **Zoho Books**: "Test connection" also reads, after its own answer is settled. The client takes a limit on tries; its write lock is unchanged.
- **Meta ads**: opening the Meta ads screen also reads the running adverts, after the screen is answered, while 27 is on. Two reads, nothing else.
- **`shopify/extensions/`**: two new folders, `pieces-card` and `pieces-for-sidekick`. Their settings files end in `.off` so that publishing the online agent does not publish them. Neither was ever built or run.
- **`quietRows` in `lib/integrations/providers/store.ts`** can look at named businesses only.
- **Shared with the online order screens**: `lib/server/online-orders.ts`, `lib/server/shopify-stock.ts` and `components/threadflo/Shell.tsx`, without a change to what they show.
- **Returns, on an item** (`components/threadflo/checks/ItemReturns.tsx`, a check that is already in use): its reasons are drawn as the two-line rows of the item's own page.

## To switch one on for a shop (not done anywhere)

1. Merge, with a founder's yes.
2. Apply these eight in this order, with a founder's yes. Each is additive, and its first lines say how to undo it. The code expects all eight.
   1. `20270101090000_connection_agents`: the switches, parcels, weight differences, payments.
   2. `20270101100000_courier_reading`: the wallet, whose turn it is to be asked about, the address for parcel news.
   3. `20270101110000_online_order_sales`: which sale was recorded for which online order.
   4. `20270101120000_shopify_more_reading`: custom lines, listing facts, reasons for returns.
   5. `20270101130000_delhivery_reading`: writes `record_courier_parcels` again, so a parcel's first news is taken however old it is. Everything else in that function is the base's.
   6. `20270101140000_gateway_reading`: an amount sent to the bank can be kept.
   7. `20270101150000_books_reading`: what Zoho Books said, in the accounting store that is already there.
   8. `20270101160000_adverts`: running adverts and what each spent, each product's address on the shop's website, and when Shopify last asked for the card.
3. Check that `CRON_SECRET` is set, set `THREADFLO_CONNECTION_AGENTS` for that business, and release the merchant app, with a founder's yes.
4. The owner turns each one on under its connection.

## When a connection is ended

| Connection | What goes | What stays |
|---|---|---|
| Shopify | Orders and their tracking, stock, customers' words for custom orders, listings, reasons for returns, each product's address on the website, when Shopify last asked for the card | The product list, a person's matches, and which sale was recorded for which order |
| Shiprocket | Parcels, weight differences, the wallet, the address for parcel news, the kept password | Nothing |
| Delhivery | Parcels, with the payouts from files | Nothing |
| Razorpay | Payments, refunds, questioned payments, amounts sent to the bank | Nothing |
| Meta ads | Adverts and what each spent | Nothing |
| Zoho Books | The sign-in | What was read: invoices, bills and bank lines, without names. The three agents say nothing while it is not connected. A founder decides whether it should go |

The owner's switches stay, so connecting again brings the same agents back on.

## Not known until a real account is connected

How Shopify's order number is written at Shiprocket and Razorpay (all three spellings are looked for: `#1042`, `1042` and Shopify's long number). Whether Shiprocket fills in the payout fields. Whether its risk band is filled in without its paid score. See the project note for the full list and the sources.
