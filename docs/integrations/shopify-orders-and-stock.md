# Shopify orders and stock

Status: **built, off by default.** Tested on a made-up shop only. Reading only: Threadflo never writes to Shopify, and an online order never changes stock here by itself.

## What the owner sees

| Screen | Where | Approved frame |
| --- | --- | --- |
| Newest online orders to send | Sales → Sales Orders | `3074:1104` |
| Online orders, one order, could not update | Sales → Sales Orders → See all | `3074:1214`, `3074:1339`, `3074:1456` |
| Stock differences | More → Connections → Shopify → Stock differences | `3074:1577` |
| Shopify connected, with what is waiting | More → Connections → Shopify | `3074:1686` |
| Check a day: one day's orders beside Shopify's own | More → Connections → Shopify → Check a day's orders | `3229:6161`, approved on 26 December |

Staff with Sales access see the orders. Only an owner or admin can connect, read again, match items, compare stock or check a day.

## What is read, and what is kept

| Read | Kept in Threadflo |
| --- | --- |
| Orders from the last 60 days: number, dates, items, totals, payment and sending state | `channel_orders` |
| Products: name, options, SKU | `channel_variant_observations` |
| Stock: pieces Shopify says it can sell, for the whole shop | `channel_stock_levels` |

A buyer's name, phone, e-mail, address and order note are never asked for. Disconnecting removes the connection, orders and stock in one step, and a read still running can save nothing after it. The product list and the matches a person confirmed stay, for connecting again.

## Orders

Reading brings the last 60 days first, then only what changed. A read that runs out of time carries on from the same page.

**Orders arrive by themselves.** A timer (`/api/integrations/shopify/timer`, in `vercel.json`) reads each connected shop's changed orders every 15 minutes, and its products and stock once a day, or at once when an order holds a product Threadflo has not seen. It skips a shop someone read in the last 10 minutes and one whose sign-in ended. An owner or admin can still press **Update now** or **Read again now**. If the timer is off or failing, the screens say how old the orders are after an hour.

| An order that is | Shown |
| --- | --- |
| On hold, scheduled or already being sent in Shopify | In **To send**, saying so instead of the payment, so nobody packs it by mistake |
| Unsent and more than 60 days old | In **To send** as "Check in Shopify", for half a year. Shopify no longer tells an app whether it was sent |
| Deleted in Shopify | In **Sent**, "Removed in Shopify". Unsent orders are asked for by name at the end of each read, because a deletion sends no change |
| Left with nothing on it | In **Sent**, "Nothing to send" |

## Checking a day

**Check a day** asks Shopify for every order placed on one day (India time, the last 59 days) and compares each with what Sales shows: order number, date, items with their quantities, total, still to pay, payment, how it is paid, and sending. Payment and how it is paid are compared apart, so a cash on delivery order that was collected never matches one that was not. It changes nothing and stores nothing, on either side.

| What it finds | Means |
| --- | --- |
| Shopify changed it after Threadflo last read | The copy is only old. **Update now** settles it |
| Not in Threadflo, or still different after an update | A mistake of ours. The screen says to tell us |
| Shopify no longer has it on this day | It was deleted there, or its date changed |
| Not the whole day | Shopify did not send every order in time. It is never shown as a match |

Both sides pass through the same reader, so a mistake in the reader itself would not show. On a shop's first day, also look down Shopify's own order list beside this screen.

## Matching products to items

Only items on sale are listed: archived and draft products need no decision. One tap confirms the items whose design, colour, size **and** SKU agree. A SKU alone can suggest an item for a person to look at. Where both sides name a colour or a size and they differ, nothing is suggested, because a SKU typed on the wrong product is common.

One Threadflo item is matched to one Shopify choice, never two (INT-CORE-002). So a shop that sells sizes online needs an item here for each colour and size, and of a cap sold plain and custom only one can be matched to that cap.

## When a stock difference is shown

Only items a person matched, on sale in Shopify, are compared. Shopify's number is beside every sellable piece in all the business's own stores, by the same rule Sell uses. Pieces with a karigar, on their way, held or damaged are left out.

One item here can hold several sizes, written on each piece. Only pieces of the size and colour the shop sells are counted, on this screen and on an order (`lib/threadflo/shop-choice.ts`, which the online agent uses too). When neither the piece nor the item says its size, nobody can tell: the item is listed as "no size or colour recorded" and not compared.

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

The first two are done once, by a founder, in Shopify's Dev Dashboard. If either is missing, the Shopify page says "This is for Threadflo to fix, not you".

1. **List our internet addresses.** Shopify wants this before a shop outside our own organisation can install the app, and from 1 January 2027 for every app like ours. Steps: [shopify/README.md](../../shopify/README.md).
2. **Allow the app to read orders.** Open Threadflo's app → Settings → Access requests → Protected customer data access → Manage, and turn on the first level (orders). Shopify gives it at once for a custom app. Do not turn on names, phones, e-mail or addresses. Apps made since 10 December 2026 [read no orders without it](https://shopify.dev/changelog/posts/new-custom-apps-must-enable-access-to-protected-customer-data).
3. **Apply** `supabase/migrations/20261224060000_channel_orders_and_stock.sql`. It needs `20261213100000`, `20261214120000`, `20261214140000` and `20261220100000`, which production has.
4. **Set** `THREADFLO_SHOPIFY_COMMERCE=1` and `THREADFLO_SHOPIFY_VARIANT_REVIEW=1` on the merchant app. Set `CRON_SECRET` too, to any long random text, if it is not there yet: without it the timer is refused and someone has to press **Update now**. Then release it.
5. **The owner connects** in More → Connections → Shopify. The first read starts by itself. A shop connected earlier presses **Read now**.
6. **Match the products.** Look through the first cards before confirming all of them.
7. **Check one day** in More → Connections → Shopify → Check a day's orders, with Shopify's own order list beside it, and ten items under Stock differences. Do this before the shop relies on it.

To switch it off, clear `THREADFLO_SHOPIFY_COMMERCE` and release. The screens go away and nothing more is read. What was read stays stored: disconnect the shop first to remove it.

## Known limits

- Stock is read once a day, or when someone presses **Read again now**. Look at **Stock differences** after pressing it.
- One read stops after about 200 seconds. Orders carry on from there next time. Products start again, so a shop with more than about 20,000 items never finishes, and the screens say to tell us.
- The matching screen loads every item at once. With 5,200 items that is about 3 MB and opens in under two seconds here. Try it before promising it to a shop with more than about 7,000.
- An order's first 20 items are read. A longer one is marked "more items in Shopify".
- What a customer asks for on a made-to-order item, such as a name to print or a picture, is not read. Staff open the order in Shopify. A proposed addition, off for everyone, reads the words (not pictures) for orders still to send: [connection-agents-shopify-listings.md](../agents/connection-agents-shopify-listings.md).
- Stock is Shopify's total for the shop, not split by location.
- An order more than 60 days old that was never sent still lowers Shopify's count, so its item can show as "fewer online".
- A product that is on sale only in another Shopify channel, such as the shop's own till, is compared like the rest.

## Checks

```
npm run test:shopify:commerce     # needs a local Postgres 16 on PATH, not as root
npm run test:shopify:variants     # the same
node scripts/ci/fast-checks.mjs sales-online-orders shopify-stock shopify-read-now shopify-timer shopify-day-check
```
