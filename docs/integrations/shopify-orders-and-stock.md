# Shopify orders and stock

Status: **built, off by default.** Tested on a made-up shop only. Reading only: Threadflo never writes to Shopify, and an online order never changes stock here by itself.

## What the owner sees

| Screen | Where | Approved frame |
| --- | --- | --- |
| Newest online orders to send | Sales → Sales Orders | `3074:1104` |
| Online orders, one order, could not update | Sales → Sales Orders → See all | `3074:1214`, `3074:1339`, `3074:1456` |
| Stock differences | More → Connections → Shopify → Stock differences | `3074:1577` |
| Shopify connected, with what is waiting | More → Connections → Shopify | `3074:1686` |

Staff with Sales access see the orders. Only an owner or admin can connect, read again, match items or compare stock.

## What is read, and what is kept

| Read | Kept in Threadflo |
| --- | --- |
| Orders from the last 60 days: number, dates, items, totals, payment and sending state | `channel_orders` |
| Products: name, options, SKU | `channel_variant_observations` |
| Stock: pieces Shopify says it can sell, for the whole shop | `channel_stock_levels` |

A buyer's name, phone, e-mail, address and order note are never asked for. Disconnecting removes the connection, orders and stock in one step, and a read still running can save nothing after it. The product list and the matches a person confirmed stay, for connecting again.

## Orders

Reading brings the last 60 days first, then only what changed. A read that runs out of time carries on from the same page.

| An order that is | Shown |
| --- | --- |
| On hold, scheduled or already being sent in Shopify | In **To send**, saying so instead of the payment, so nobody packs it by mistake |
| Unsent and more than 60 days old | In **To send** as "Check in Shopify", for half a year. Shopify no longer tells an app whether it was sent |
| Deleted in Shopify | In **Sent**, "Removed in Shopify". Unsent orders are asked for by name at the end of each read, because a deletion sends no change |
| Left with nothing on it | In **Sent**, "Nothing to send" |

## Matching products to items

Only items on sale are listed: archived and draft products need no decision. One tap confirms the items whose design, colour, size **and** SKU agree. A SKU alone can suggest an item for a person to look at. Where both sides name a colour or a size and they differ, nothing is suggested, because a SKU typed on the wrong product is common.

## When a stock difference is shown

Only items a person matched, on sale in Shopify, are compared. Shopify's number is beside every sellable piece in all the business's own stores, by the same rule Sell uses. Pieces with a karigar, on their way, held or damaged are left out.

Shopify takes a piece off its count when it is ordered. Threadflo does when staff record the sale, and nothing says whether they have. So with orders waiting to be sent, any count between the two is right.

| Threadflo | To send | Shopify | Shown |
| --- | --- | --- | --- |
| 8 | 0 | 10 | 2 more online |
| 6 | 0 | 5 | 1 fewer online |
| 8 | 1 | 7 or 8 | Nothing. The order explains it |
| 8 | 1 | 5 | 2 fewer online |
| 0 | 0 | 3 | Can oversell |
| 1 | 1 | 1 | Can oversell: the only piece is promised and Shopify still sells it |

An item Threadflo has never recorded a piece of is **not** counted as nought. It is listed as "no stock in Threadflo yet", so a shop that has just imported its items is not told that everything can oversell.

## Switching it on for a shop

1. **In Shopify's Dev Dashboard**, open Threadflo's app → Settings → Access requests → Protected customer data access → Manage, and turn on the first level (orders). Shopify gives it at once for a custom app. Do not turn on names, phones, e-mail or addresses. Apps made since 10 December 2026 [read no orders without it](https://shopify.dev/changelog/posts/new-custom-apps-must-enable-access-to-protected-customer-data). If it is missing, the Shopify page says "This is for Threadflo to fix".
2. **Apply** `supabase/migrations/20261224060000_channel_orders_and_stock.sql`. It needs `20261213100000`, `20261214120000`, `20261214140000` and `20261220100000`, which production has.
3. **Set** `THREADFLO_SHOPIFY_COMMERCE=1` and `THREADFLO_SHOPIFY_VARIANT_REVIEW=1` on the merchant app, and release it.
4. **The owner connects** in More → Connections → Shopify. The first read starts by itself. A shop connected earlier presses **Read now**.
5. **Match the products.** Look through the first cards before confirming all of them.
6. **Compare one day** of orders and ten items with Shopify by hand before the shop relies on it.

To switch it off, clear `THREADFLO_SHOPIFY_COMMERCE` and release. The screens go away and nothing more is read. What was read stays stored: disconnect the shop first to remove it.

## Known limits

- Someone presses **Read again now**. Nothing is read on a schedule.
- One read stops after about 200 seconds. Orders carry on from there next time. Products start again, so a shop with more than about 20,000 items never finishes, and the screens say to tell us.
- The matching screen loads every item at once. With 5,200 items that is about 3 MB and opens in under two seconds here. Try it before promising it to a shop with more than about 7,000.
- An order's first 20 items are read. A longer one is marked "more items in Shopify".
- Stock is Shopify's total for the shop, not split by location.
- An order more than 60 days old that was never sent still lowers Shopify's count, so its item can show as "fewer online".
- A product that is on sale only in another Shopify channel, such as the shop's own till, is compared like the rest.

## Checks

```
npm run test:shopify:commerce     # needs a local Postgres 16 on PATH, not as root
npm run test:shopify:variants     # the same
node scripts/ci/fast-checks.mjs sales-online-orders shopify-stock shopify-read-now
```
