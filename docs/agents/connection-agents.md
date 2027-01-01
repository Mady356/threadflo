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
| `scripts/connection-agents/fake-db.mts` | a made-up database for agent tests; any other address fails the test, so no test can call a provider |

## What is built

| # | Agent | Key | State |
|---|---|---|---|
| 1 | Orders that need you | `orders-need-you` | Built: the row on Sales, its list, and "Where it is" on an order |
| 2 to 27 | The rest | see the registry | Not built in this branch: each says nothing |

## To switch one on for a shop (not done anywhere)

1. Merge, with a founder's yes.
2. Apply `20270101090000_connection_agents` and any later migration an agent names, with a founder's yes. Each is additive.
3. Set `THREADFLO_CONNECTION_AGENTS` for that business and release the merchant app, with a founder's yes.
4. The owner turns each one on under its connection.

## Not known until a real account is connected

How Shopify's order number is written at Shiprocket and Razorpay (all three spellings are looked for: `#1042`, `1042` and Shopify's long number). Whether Shiprocket fills in the payout fields. Whether its risk band is filled in without its paid score. See the project note for the full list and the sources.
