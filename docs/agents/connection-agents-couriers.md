# The eight agents that read a shop's parcels

Status: **proposed, built for review, off for everyone.** Nothing is released, and no real courier account was used. Read `connection-agents.md` first. These eight only read what is stored. They call no courier, change nothing and add no database update of their own.

| # | Key | What it says, and where | What it reads |
|---|---|---|---|
| 10 | `failed-deliveries` | Online orders, under Sent: "2 could not be delivered", each with the courier's reason and which try. On the order: the reason and the tries, inside "Where it is" while 1 is on, and a button that opens the courier's own panel | Parcels marked failed, at Shiprocket and Delhivery |
| 11 | `parcels-not-moving` | Online orders, under Sent: "3 not moving". On the order: one line | Booked, moving, lost and damaged parcels, at both |
| 12 | `came-back` | Online orders, under Sent: "3 came back" and "On the way back". "Not checked in" where that is known. On the order: the courier's date, and a button to Threadflo's returns screen | Returned and returning parcels, at both; and for a sale recorded from the online order (agent 3), whether its pieces were taken back |
| 13 | `cash-owed` | Its own list: late, due, not known, paid out. One row on Online orders, under Sent, under "Cash on delivery", when something is late | Delivered cash-on-delivery parcels at Shiprocket |
| 14 | `weight-charges` | Its own list, each charge beside what the same piece usually weighs | Shiprocket's weight differences, parcels, and what is on each online order |
| 15 | `risky-orders` | On a cash-on-delivery order not sent yet: "Shiprocket marks this order high risk" | The risk band Shiprocket put on the order |
| 16 | `wallet-low` | Online orders, under To send: the wallet and what a usual day's labels cost | `courier_wallets`, and the freight of recent parcels |
| 26 | `sending-costs` | Its own page for one month, with links to the months either side | Shiprocket parcels, and Razorpay payment fees when it is connected |

13, 14, 16 and 26 are for an owner or admin only. 10 to 13 also feed "Orders that need you".

**None of them** answers a courier, contacts a customer, adds stock, marks anything paid, holds an order, adds money to the wallet, questions a charge, or works out profit.

## Starting numbers

All are first guesses.

| What | Start | Can the shop change it |
|---|---|---|
| 11, not picked up after | 2 days | Yes |
| 11, no news for | 3 days | Yes |
| 12, a parcel that came back stays listed for, unless it is checked in sooner | 14 days | Yes |
| 13, late after | more than 9 days | Yes |
| 10, 11 and the way back in 12: a parcel no courier was asked about for this long is left out. A lost or damaged parcel leaves after the same time | 30 days, about how far back Shiprocket lists orders | No, in code |
| 14, other parcels of the same piece before it says "usually" | 3 | No |
| 16, oldest wallet balance used | 2 days | No |
| 16, a usual day is the middle one of the last | 30 days, without today | No |
| 16, fewest to tell by | 3 days and 5 parcels | No |

## What the readers must do for these to be right

- **Say up to when the courier's whole list of changes was gone through.** The reader saves only what changed, so a parcel that stopped moving keeps an old `observed_at`. Days in 11 and 13 are counted to the later of `observed_at` and the connection's last whole read, never beyond now (`readTo` in `parcels.ts`). The reader says so in two places: `last_read_at`, and `last_read_summary.parcels.upTo`. Both are needed, because signing in and the plain "Read again now" move `last_read_at` without asking about parcels. So when Shiprocket has signed Threadflo out, or the owner has just signed in again, parcels do not all turn "not moving" or "late". A reader that stopped half way or was refused moves neither.
- **Set `payout_state` to `due` only when Shiprocket says the money is not paid out yet.** Empty is shown as "not known", and is never late.
- Leave `state_at` empty when the courier gives no time.
- Fill `courier_wallets` with `provider_account_id`. A balance of another account is not used.

## Where this differs from the drawings, and why

- **11 says "No news since 26 Dec", where the drawing says "No scan since 26 Dec".** Without Shiprocket's own push, the newest date known may not be a scan. "No news" is true either way.
- **12 says "not checked in" only where that is known, and its name is now "Parcels that came back".** When the sale was recorded from the online order, Threadflo knows whether its pieces were taken back. Once all of them were, the parcel leaves the list. When none was, it says "not checked in". When only some were, or the sale was not recorded from the order, it says neither and lists the parcel for 14 days. A piece put back by correcting stock, and not on the returns screen, still counts as not checked in. The returns screen opens at its start, not on that order: there the staff find the sale themselves.
- **12 has no place names.** "Left Pune" would be near the customer, and no place is stored. It says "Coming back since 30 Dec".
- **10, answering from Threadflo, is not built** (marked Later). For Delhivery it does not say when the parcel comes back, because Delhivery's time to answer is not known. After two days the Shiprocket words become "Unless answered, soon".
- **10 does not add "On the way" lines** for parcels that are fine.
- **13 has two more groups:** due but not late, and not known. When Shiprocket says nothing at all of payouts, the page says so and calls nothing late.
- **14 falls back to the weight the shop entered** when fewer than three parcels can tell. A charge at the piece's usual weight, or one Shiprocket says is settled, is listed apart and not counted.
- **15 quotes the band.** The quote can hold Shiprocket's own short forms, as it wrote them.
- **26 counts a parcel that came back once.** Freight holds the parcels that did not come back. Both ways of the others, and those still on the way back, are in their own row, so the rows add up. The sum is of the whole rupees the rows show. The cost for each parcel shows only when every cost is known. Razorpay's fee already holds its GST, so the tax is not added again. It counts every online payment of the month, not only those for these parcels. "See by item" is not built.

## How it was checked

`scripts/connection-agents-couriers-tests.mts`, on made-up parcels in a made-up database: each agent's cases, each number of days at its edge, empty and unknown values, both couriers, another business, an older account, owner-only, what was taken back, days up to the courier's last whole read, each alone and all together, more than a thousand parcels, a database that cannot answer, and that no customer detail reaches a line.

`scripts/connection-agents-together-tests.mts` runs the real reader on a made-up Shiprocket and asks 11, 13, 14, 15 and 16 about what it stored. `scripts/connection-agents-shopify-orders-db-tests.mts` takes a sold piece back through the app's own returns function.

The screens were looked at in a browser on a made-up shop, at phone size. **Not checked:** a real phone.

**Only a real account can tell:** whether Shiprocket fills in payouts, weights, freight and the risk band; the names of its bands (its reference does not list them, so any band with the word "high" counts); the words it uses for a settled weight charge; how it writes the shop's order number.
