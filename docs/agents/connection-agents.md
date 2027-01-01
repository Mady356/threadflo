# Agents on a shop's connections

Status: **proposed, built for review, off for everyone.** Asked for by Maadhavan on 1 January 2027: "build all, first design in Figma, keep it switched off until we review each one." The list and the research are in the project note `product/agents-on-connections-20270101.md`. The drawings are in Figma, page "90 · Proposed", group "Agents on connections · proposed" (sections AC0 to AC10). Nothing here is approved scope (INT-AGT-008), nothing is released, and the database update is not applied anywhere.

## What it is

Twenty-seven agents that run on Shopify, Shiprocket, Delhivery, Razorpay, Zoho Books and Meta ads. None has a menu, a name on a screen or a badge. Each adds a line to a screen people already use, only when there is something to say. **They read and tell. None changes anything at a provider**, records a sale, marks anything paid or changes stock.

## Three switches, all off

An agent says something only when all three hold:

1. **Threadflo's own switch.** `THREADFLO_CONNECTION_AGENTS` on the server names the business: `<business id>` for every agent, or `<business id>:key+key` for some. Comma between businesses. There is no word for "everyone". Blank is off. (`lib/connection-agents/release.ts`)
2. **The connection is there.** Each agent lists its home connections in `lib/connection-agents/registry.ts`.
3. **The owner's switch.** An owner or admin opens the connection, then "What Threadflo tells you", then the agent, then "Turn it on". Stored in `connection_agent_switches`.

While nothing is released for a business, its screens ask the server nothing new and the server asks the database nothing new. Ten agents are about the shop's money (`ownerOnly`): for anyone but an owner or admin they do not exist.

## How it is put together

| Part | Where |
|---|---|
| The list: key, number, name, home, the screens it speaks on, and the words its own page shows | `lib/connection-agents/registry.ts` |
| What an agent may add to a screen (`Line`) and what one of its own pages holds (`View`) | `lib/connection-agents/lines.ts` |
| One file for each agent's code | `lib/server/connection-agents/agents/<key>.ts` |
| Who is asked what; one agent failing hides only itself | `lib/server/connection-agents/index.ts`, `state.ts` |
| Parcels and payments as the providers report them, and how they join an online order | `lib/server/connection-agents/parcels.ts`, `gateway.ts` |
| The three addresses the screens ask | `app/api/connection-agents/` (`route.ts`, `lines/`, `view/`) |
| The screens: the list, one agent's page, an agent's own list or record | `components/threadflo/agents/`, `app/more/integrations/tells/` |
| Where lines can appear on existing screens | `SlotLines`, `TellsRow`, `InvoiceLines` in `components/threadflo/agents/slots.tsx` |
| Tables and functions | `supabase/migrations/20270101090000_connection_agents.sql` |

An agent's file exports `agent: AgentModule` with any of: `count` (the words beside its name in the list), `lines` (one function for each screen it speaks on), `views` (its own pages), `needs` (things that need a person, which "Orders that need you" gathers) and `file` (a file the shop chose on one of its pages). An agent that is not built yet exports `{}` and says nothing.

The screens a line can be added to (`Slot`): `sales_orders`, `online_orders`, `online_order`, `stock_differences`, `items`, `item`, `item_returns`, `jobs`, `invoice`, `supplier`.

## Rules for every agent

- **Read what is stored.** No screen request calls a provider. Readers run on a person's "Read again now" or a timer, store what they read, and the agents read the store.
- **A provider file can build only the requests it lists**, all of them reads (plus sign-in and sign-out where the provider has those). Say the list in the file's first comment. Shiprocket and Delhivery keys could also book parcels; our code is the only guard.
- **Keep nothing a customer could be known by.** No name, phone number, e-mail address, street address or PIN code is stored, logged or shown. Providers send them; readers drop them before anything is saved. A courier's reason for a failed delivery is kept as at most 120 characters with any run of six or more digits removed.
- **The provider's word stays the provider's.** "Delivered", "came back", a risk band, a payout: say "says the courier", "Shiprocket marks…". Never state it as fact, and never act on it. A courier update never posts stock.
- **Never profit, never a forecast, never a purchase draft** (`finance.profit`, `forecast.demand` and `purchase.draft` stay off). Costs and cash only.
- **Never mark anything paid. Never record a sale. Never start a job.** Open the existing screen, ready, and let staff confirm.
- **Every number of days or rupees is a first guess of ours.** Put it in the agent's `settings` so the shop can change it. State the starting value in this file.
- **Plain words.** What a shop owner would say: "failed delivery", not NDR; "came back", not RTO; "cash on delivery", "payout", "weight charge". The word "agent" never reaches a screen.
- **Made-up data only** in tests, fixtures, screenshots and pull requests.
- **Keep the file version.** Where an engine already works from a file the shop has, it still does.

## Tests

| Suite | What it covers |
|---|---|
| `scripts/connection-agents-tests.ts` | the list, Threadflo's own switch, the words for an order |
| `scripts/connection-agents-server-tests.mts` | who is asked what; nothing asked while off; owner-only; joins by order number; agent 1 |
| `scripts/connection-agents-db-tests.mts` | the tables and functions on a real Postgres with every migration (needs `initdb` on the PATH and a user that is not root) |
| `scripts/connection-agents-couriers-tests.mts` | agents 10 to 16 and 26, on made-up parcels |
| `scripts/connection-agents-shiprocket-reading-tests.mts` | the Shiprocket reader, its timer, the push, "keep Threadflo signed in" |
| `scripts/connection-agents-shopify-orders-tests.mts` | agents 2, 3 and 5 |
| `scripts/connection-agents-shopify-listings-tests.mts` | agents 4, 6, 7 and 8, and what is asked of Shopify for them |
| `scripts/connection-agents-together-tests.mts` | the real Shiprocket reader and the agents that read its store, in one run |
| `scripts/connection-agents-{shiprocket-reading,shopify-orders,shopify-listings}-db-tests.mts` | each later migration, on a real Postgres with every migration applied |
| `scripts/connection-agents-shopify-orders-browser-tests.cjs`, `scripts/shiprocket-flow-browser-tests.cjs` | Record sale, and the Shiprocket screens, in a browser |
| `scripts/connection-agents/fake-db.mts` | a made-up database for agent tests; any other address fails the test, so no test can call a provider |

## What is built

| # | Agent | Key | State |
|---|---|---|---|
| 1 | Orders that need you | `orders-need-you` | Built: the row on Sales, its list, and "Where it is" on an order |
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
| 9, 17 to 25, 27 | The rest | see the registry | Not built in this branch: each says nothing |

10 to 16 and 26 read what the [Shiprocket reader](connection-agents-shiprocket-reading.md) stores. Nothing reads Delhivery in this branch, so 10 to 12 have only Shiprocket's parcels.

A courier's reader that wants the days in 11 and 13 counted past each parcel's own reading must set both `last_read_at` and `last_read_summary.parcels.upTo`, and only after its whole list (`readTo` in `parcels.ts`).

## Changes outside the agents' own files

- **`middleware.ts`**: two addresses pass without a sign-in, `/api/integrations/couriers/timer` (the route checks `CRON_SECRET`) and a POST to `/api/parcel-news/<id>` (the route checks the id and its token).
- **`vercel.json`**: the couriers' timer, at 8 and 38 minutes past each hour. While the setting is blank it asks the database nothing.
- **Selling**: a trigger on `sales_visits` ties a confirmed sale to its online order, only while agent 3 is on and only for a draft opened from Record sale. The Sell screen and its server route are unchanged.
- **The Shiprocket screen**: a tick box, "Keep Threadflo signed in" (unticked), and "Parcel news from Shiprocket". Both only once something is released.
- **The Shopify reader** (`lib/integrations/providers/shopify.ts`, `lib/integrations/shopify/`): more questions, asked only while an agent that needs them is on.
- **Shared with the online order screens**: `lib/server/online-orders.ts`, `lib/server/shopify-stock.ts` and `components/threadflo/Shell.tsx`, without a change to what they show.

## To switch one on for a shop (not done anywhere)

1. Merge, with a founder's yes.
2. Apply these four in this order, with a founder's yes. Each is additive, and its first lines say how to undo it. The code expects all four.
   1. `20270101090000_connection_agents`: the switches, parcels, weight differences, payments.
   2. `20270101100000_courier_reading`: the wallet, whose turn it is to be asked about, the address for parcel news.
   3. `20270101110000_online_order_sales`: which sale was recorded for which online order.
   4. `20270101120000_shopify_more_reading`: custom lines, listing facts, reasons for returns.
3. Check that `CRON_SECRET` is set, set `THREADFLO_CONNECTION_AGENTS` for that business, and release the merchant app, with a founder's yes.
4. The owner turns each one on under its connection.

## Not known until a real account is connected

How Shopify's order number is written at Shiprocket and Razorpay (all three spellings are looked for: `#1042`, `1042` and Shopify's long number). Whether Shiprocket fills in the payout fields. Whether its risk band is filled in without its paid score. See the project note for the full list and the sources.
