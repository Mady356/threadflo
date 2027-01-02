# Shopify orders: what can go today, sales not recorded, why stock differs

Status: **proposed, built for review, off for everyone.** Agents 2, 3 and 5 of [the list](connection-agents.md). They need no new permission from Shopify. The database update `20270101110000_online_order_sales` is not applied anywhere.

## For the founder to decide

1. **Which number does the sale carry?** Built the way that changes least: an ordinary sale with Threadflo's own next bill number. Shopify's order number is kept with it as a reference, and does not print on the bill. If Zoho Books or an accountant also takes orders straight from Shopify, the same order would be counted twice there. The other choice is to carry Shopify's number as the bill number. Ask the accountant before the first real shop.
2. **Where was it delivered, for GST?** GST goes by the buyer's state, which Threadflo never reads. A counter sale says "collected here" by itself. This one does not: Sell asks, and the sale cannot be recorded until staff answer. "Deliver to customer" in Sell wants the state **and an address** typed in, and each item set to "Deliver". So a correct bill for another state means typing an address today. Choose: accept that, ask only for the state, or read only the state from Shopify.
3. **How was it paid?** Sell knows cash, UPI, card and bank. There is no "online, through Shopify". Staff choose the nearest, and nothing is filled in for them.
4. **Sales already recorded the ordinary way.** Only a sale opened from the order counts. On the first day every order sent in the last 30 days is listed, also those staff already typed into Sell. Recording one again counts it twice. The order says so, but there is no "already recorded" button. Should there be one?

## 2 · Orders that can go today

On Online orders, under To send, in place of the row's usual note. On the order, after the number of pieces.

| What is known | On the row | On the item |
|---|---|---|
| "Custom orders to make" (4) is on, and a line of the order has something to print or choose | To be made first | to be made first |
| Every item is matched and free in this shop | Can go today | in the shop |
| A karigar has enough | Waits for Ramesh · 1 pc due Thursday | with Ramesh · due Thursday |
| Free in another shop of the business | In another shop of yours | in another shop of yours |
| A piece exists but is held, damaged or on its way | No free piece in the shop | no free piece |
| An open job typed by hand names no item, or the item has several sizes | Not in the shop · karigar not known | none in the shop · karigar not known |
| None of these, in any shop | No piece anywhere for 1 | no piece anywhere |
| Not matched, no size written on the piece, or never counted | the usual words stay | the usual words stay |

- It reads the stored orders, the pieces by the same rule Sell uses, and pieces with karigars counted as [sold out pieces](sold-out-pieces.md) counts them.
- It says nothing of an order on hold, cancelled, a test, or more than 60 days old. Of an order sent in part, only the rest counts. While 4 is off, a custom piece is not known, and its order can say "Can go today".
- A karigar's name shows only to somebody who may see the shop the job belongs to. With several jobs, the last due date is given, and none if one job has no date.
- **It never** holds a piece or promises a date. Two orders wanting the same last piece both say "Can go today".
- No starting numbers.

## 3 · Sent, sale not recorded

On Online orders, under Sent: "2 with no sale recorded" comes last of the groups, because nothing runs out on it: ten rows and then "See all". An order in a more urgent group is left out here, and still in the list. Each opens **Record sale**. On the order: the same button, or "Sale recorded" with a link to it. It also feeds "Orders that need you".

Record sale shows the items, which of them cannot go in because they are not matched, and the total. "Open the sale" saves an ordinary draft and opens it in Sell. Staff choose the exact piece, answer the GST question, say how it was paid, and confirm there. The price is what the customer paid for each item. If that differs from the shop's own price, Sell asks for a manager, as it does today. Delivery charges are not added: the screen shows Shopify's total beside the sale's.

**No sale is asked for when the parcel did not arrive.** While the courier says an order's parcel is coming back, came back, is lost, is damaged or was cancelled, the order is not listed, and Record is not offered. The order says "The courier says this parcel came back, so there is no sale to record unless it is sent again." It is listed again once another parcel is known, or Shopify holds more tracking numbers than there are parcels known. When the parcels cannot be looked up, nothing is said. With no parcel known, it is asked for as before.

**How the order is remembered.** The draft carries the order's number. When staff confirm the sale, the database ties the two in the same step (`online_order_sales`). One order has one sale: a second is refused whole, with no sale, stock or money recorded. A cart from which all the order's items were removed is not tied. The tie outlives disconnecting Shopify, so connecting again does not ask twice.

- **It never** records the sale, changes stock, marks anything paid, guesses that another sale was for the order, or asks for the customer.
- **Starting number:** orders sent in the last **30 days** (1 to 60). The day it was sent is the first of the order's tracking entries. Where there is none that day is not known, and the day it was ordered counts. An older order still has the button on its own page.
- **Tracking entries are not read for agent 3 alone.** They are read while 4, 6, 7, 8 or an agent of Delhivery is on. With only 3 on, rows say "Sent · ordered 27 Dec". Reading them for 3 as well would cost one more question to Shopify for each ten changed orders that hold a sent one, and one reading of the last 60 days when it is switched on. That is for the founder to decide (`OURS` in `shopify-wanted.ts`).
- An order sent in part is not listed until the rest has gone.
- If the owner switches this off while such a draft is open, confirming it is an ordinary sale and is not tied. Switched on again, the order is listed.

## 5 · Why stock differs

On Stock differences, one line under an item when a reason fits:

- "Likely: 1 sent on order #1036, and no sale is recorded." Shopify has fewer, and no more were sent than are missing.
- "Likely: 2 sold in the shop since Shopify was last right." Shopify has more, and at least that many of that size were sold at the counter lately. Sales opened from an online order are left out.
- "No piece here. Shopify still sells 3." Only the two counts again, so it does not say "Likely".

Otherwise nothing. Like the screen, it is for an owner or admin only. **It never** changes either count; the drawn screen to set Shopify's number is not built. It works with agent 3 off, but then no order has a sale tied to it, so "no sale is recorded" can be wrong for a sale typed into Sell. **Starting number:** shop sales from the last **30 days** (1 to 90). Threadflo does not know when Shopify was last right.

## Where the code is

`lib/server/connection-agents/shopify-orders.ts` answers "has a sale been recorded for this order?" for both 3 and 5. The words are in `lib/connection-agents/can-go.ts` and `stock-why.ts`, the draft in `lib/threadflo/online-sale.ts`, karigar pieces in `lib/server/connection-agents/karigar-pieces.ts`, and the screen in `components/threadflo/sales/OnlineOrderSale.tsx`.

## How it was checked

```
node --import tsx --test scripts/connection-agents-shopify-orders-tests.mts
PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-shopify-orders-db-tests.mts   # not as root
FINAL_TEST_BASE=http://localhost:3198 node --import tsx scripts/connection-agents-shopify-orders-browser-tests.cjs   # beside `npx next dev -p 3198`
```

The database test runs every migration and confirms sales through the app's own function, with the agent off and on. It also takes a piece of a recorded sale back, which is how agent 12 knows a parcel was checked in. The browser test opens the draft in the real Sell screen with made-up answers from the server. The Sell screen and its server route were not changed, and `test:sales:v2` passes.

On 1 January 2027 the whole of it was also done in a browser on a made-up shop: Record, Sell, checkout with "collected here", an issued invoice, the order no longer listed, and the piece out of stock.

**Not checked:** the same with "Deliver to customer"; two people confirming the same order at the same moment; a shop with thousands of orders.

**Only a real shop can say:** whether Shopify gives a tracking number and time for its orders; whether line totals include GST, which the sale assumes; how often pieces lack a size.

## Different from the drawing

- The row ends with how many items the order has, which the screen adds. So "No piece anywhere · 1 of 3 items" became "No piece anywhere for 1 · 3 items".
- Record sale opens Sell instead of recording by itself. The exact piece, GST and payment are asked there.
- Orders with no sale also stay in the list below, marked, because that list is the shop's whole history.
- "Paid · Online, through Shopify" became "Shopify says · Paid".
