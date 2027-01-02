# Reading Shiprocket for the agents

Status: **proposed, built for review, off for everyone.** Part of `docs/agents/connection-agents.md`. This part has no agent of its own. It reads Shiprocket and stores what it said, so that agents 10 to 16, 24 and 26 have something to read. The database update is not applied anywhere.

## What it reads, and what is kept

Threadflo can build eight requests to Shiprocket and no others (`lib/integrations/providers/shiprocket.ts`). Two sign in and sign out. Six only read:

| Read | What is kept | For |
|---|---|---|
| Orders, by the day they last changed | Where each parcel is, in Shiprocket's words; waybill, courier, the shop's own order number, cash to collect, risk band, dates | 10 to 13, 15 |
| One order | What the parcel cost, charged and entered weight, the payout | 13, 14, 26 |
| Failed deliveries | The courier's reason and the number of tries | 10 |
| Weight differences | Charged and entered weight, the extra amount | 14 |
| Wallet balance | The balance and when it was read | 16 |
| Shipments (already there) | How many, and the latest status | the connection's own page |

Shiprocket sends the buyer's name, phone number, e-mail, address and PIN code with most of these. None is stored, logged or put in an error. A courier's reason is kept as at most 120 characters, without any run of six or more digits or an e-mail address.

It never answers a failed delivery, books, cancels, questions a charge, adds money, or saves an address through Shiprocket's API. Shiprocket has no read-only sign-in, so this file is the only guard.

**A parcel's own id** in the store is Shiprocket's order number, because all its answers and its push carry that one. For an order sent in several parcels, the first has the order's number and the others `<order>/<shipment>`.

**Empty means "not known".** An empty payout field is never stored as "not paid", and a cost of ₹0 is not stored.

## When it reads

Only for a business named in `THREADFLO_CONNECTION_AGENTS`, signed in to Shiprocket, with at least one Shiprocket agent switched on, or 24 (Unexplained bank lines), which explains its payouts.

- **When an owner or admin presses "Read again now".** With no agent on, the button does exactly what it did before.
- **Every half hour**, on the one timer all readers share (`/api/integrations/couriers/timer`, in `vercel.json`). It needs `CRON_SECRET`. While the setting is blank it answers at once and asks the database nothing.
- **When Shiprocket sends news by itself**, if the shop set that up (below).

A read can stop half way. What was read is stored, and the next one goes on from there. The time of the last read moves only when every changed order was gone through, and then to when that was begun. A read that stopped half way or was refused leaves it alone, because agents 11 and 13 count days up to it.

## Parcel news from Shiprocket

On the connected Shiprocket screen, the owner makes an address and a token and pastes both in Shiprocket under Settings, API, Webhooks. Shiprocket then tells Threadflo each time a parcel moves. The token is shown once and stored only as a hash. "Make a new one" ends the old token. A wrong or missing token, an unknown address, or a shop with nothing switched on all get the same "Not found", and nothing is stored.

## Keep Threadflo signed in

A tick box when signing in, unticked. Unticked: as today, the password is used once and never stored. Ticked: it is stored sealed, as the sign-in itself is, and Threadflo signs in again by itself when the sign-in ends. It is deleted when the owner unticks it, signs in again without the tick, disconnects, or when Shiprocket refuses it. It is never sent to a browser.

## Disconnecting

Everything above goes: parcels, weight differences, wallet, the address and its token, the kept password. The database does this itself when the connection's row goes.

## Starting numbers, all first guesses

| What | Number |
|---|---|
| Orders asked about one by one in one read | 100, the longest waiting first |
| The same order asked about again after | 20 hours |
| A parcel no longer asked about after | 90 days without a change |
| How far back the first read goes | 29 days (Shiprocket refuses more than 30) |
| Weight differences | the last 30 days |
| Timer | every 30 minutes, and not within 20 minutes of the last read |
| Time for one read | 60 seconds |

## How it was checked

| Suite | What it covers |
|---|---|
| `scripts/connection-agents-shiprocket-reading-tests.mts` | every status, what is kept and dropped, stopping half way, the limit, off means off, the push's refusals, the kept password, disconnect |
| `scripts/connection-agents-shiprocket-reading-db-tests.mts` | the tables on a real Postgres: repeats, late news, whose turn it is, nothing left after a disconnect (needs `initdb` and a user that is not root) |
| `scripts/shiprocket-connection-tests.ts` | the eight requests and no other |
| `scripts/shiprocket-flow-browser-tests.cjs` | the screens, released and not |

A made-up Shiprocket was used for all of it. **Nothing was read from a real account.**

## What only a real account can confirm

- How the shop's order number is written. It is kept unchanged.
- Whether the payout fields are ever filled in, and with which words. Only plain ones are understood ("Remitted", "Paid", "Pending", "Not remitted" and the like). "Processed", "Unknown" and "Not applicable" are not taken to mean the money is owed. Anything else stays not known. Shiprocket gives no payout amount, so none is stored.
- Whether the risk band is filled in without its paid score.
- Whether "changed since" also brings orders made more than 30 days ago.
- Whether an order's "last changed" time moves with every change of status, and how that time is written. **Check this before agent 11 is switched on without the push:** if it does not move, a parcel on its way would be called "not moving".
- Whether freight already includes the cash-on-delivery charge.
- Whether weight differences can be read 30 days at a time.
- Whether a customer's own returns are in the order list. If they are, they count as coming back once collected.
- Shiprocket's own push, with a real parcel.

## Things to know

- **The API user needs Orders as well as Shipments.** Shiprocket lets nobody list orders without it. The form step says so once something is released. A shop that connected earlier must add Orders in Shiprocket; until then the page says so, and failed deliveries, weights and the wallet are still read. The Orders module could also create and cancel orders; Threadflo's code cannot.
- **Last scan.** Shiprocket's order list has no scans. Without the push, "last scan" is the newest date known, or when Shiprocket last changed the order. With the push it is the real scan. So the screens say "No news since", not "No scan since".
- **Lost, damaged and failed are wide.** "Untraceable" is stored as lost, "Destroyed" and "Disposed off" as damaged, "Issue related to the recipient" as failed. Shiprocket's own words are kept beside each.

## Where it differs from the drawing

- **Parcel news from Shiprocket** was not drawn. It is plain: the address, the token, three steps, and when news last came. "Webhooks" is on the screen because that is the name of the page in Shiprocket.
- On the connected screen the tick box shows only while the password is kept, to untick it. Ticking it needs the password, so that is part of signing in.
- The form step says "Shipments and Orders", the first step adds a line about orders, and the disconnect message says what is deleted. All three only once something is released.

## To switch it on (not done anywhere)

As in `docs/agents/connection-agents.md`, and also apply `20270101100000_courier_reading` after `20270101090000_connection_agents`, and check that `CRON_SECRET` is set.
