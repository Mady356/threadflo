# Razorpay: reading it, and the four lines that use it (19 to 22)

Status: **proposed, built for review, off for everyone.** Not applied, not released, never tried on a real Razorpay account. The base and its rules are in `connection-agents.md`.

## Reading Razorpay

`lib/integrations/providers/razorpay.ts` lists in its first comment every request it can build. All are reads: payments, one payment, refunds, questioned payments, amounts sent to the bank, and which payments were in them. Signing in and out are the only other requests. A test proves nothing else can be built.

`readRazorpayPayments(business)` in `lib/server/connection-agents/readers/razorpay.ts` is one run for one business. "Read again now" on the Razorpay screen calls it, and the one timer, twice an hour.

- It does nothing unless one of 19 to 22, 24 (Unexplained bank lines) or 26 (Sending costs) is released for the business, connected and switched on.
- First run: the last 30 days. Later: from two days before the last one, and further back for what was not finished: payments not sent to the bank (30 days), refunds (90 days), questioned payments (180 days).
- At most 60 requests, and about a minute, in one run. A run that stops goes on from the same page next time. Only a run that reached the end moves the date of the last read.
- Kept: amounts in rupees, fees, GST, dates, how it was paid, Razorpay's own references, the bank's reference, the bank's reason (at most 200 characters, long numbers and addresses with @ removed), and an order number. The payer's name, phone, e-mail, UPI address, card and notes are never stored.
- An order number is looked for in ten named notes (such as `shopify_order_id`) and in the order's receipt on the settlement line. Anything not plainly an order number is dropped, and so is any value shaped like an Indian mobile number.
- Disconnecting now also removes what was read. Signing in to another Razorpay account removes the first one's payments.
- Payments in another currency are left out.
- **A fee holds its GST.** Razorpay's page on [payments](https://razorpay.com/docs/api/payments/fetch-all-payments/) says "Fee (including tax)", and the sample on its [settlement page](https://razorpay.com/docs/api/settlements/fetch-recon/) adds up that way. So amount less fee is what goes to the bank, and the tax is never counted beside it. 20, 24 and 26 all use `feesOf` in `gateway.ts`.

## The four

| # | Says, and where | Reads | Never | Starting number |
|---|---|---|---|---|
| 19 | On an invoice with money outstanding: "Says it is paid? · Look". Its page lists payments of exactly that amount, and when Razorpay was last read. "Record payment" opens the existing screen | Stored payments, the invoice's balance | Says whose payment it is, or marks the invoice paid | Look back 7 days |
| 20 | Its own list, for owners and admins: each amount sent to the bank, the orders in it, fees, the last four characters of the bank reference; on top, what has not gone yet | Stored payments, refunds and amounts sent | Changes anything | The latest 20 amounts |
| 21 | On Sales, for owners and admins: "A bank is questioning ₹3,499 · answer by 6 Jan". Its page: the bank's reason, the facts stored about the order and parcel, and "Copy the proof" | Stored questioned payments, the order, the courier's word | Answers the bank | none |
| 22 | On an order Shopify shows as refunded: "Refund of 29 Dec failed · not sent again", or waiting | Stored refunds, the order | Sends a refund | Waiting 3 days or more |

21 and 22 also feed "Orders that need you". While its row is on Sales Orders, 21 adds none of its own there, unless the order is in that list for a more urgent reason. "Copy the proof" gives amounts to the paisa, because the bank compares them with its own. A failed refund goes quiet once a later refund of at least that amount on the same payment did not fail.

## Before switching on

Apply `20270101090000_connection_agents`, then `20270101140000_gateway_reading` (it lets the store keep an amount sent to the bank). Without the second, a reading fails. Both need a founder's yes.

## Checked

- `scripts/connection-agents-razorpay-tests.mts`: a made-up Razorpay and database. Only reads; paise to rupees; nothing of the payer kept, logged or shown; nothing read while off; repeated, stopped and resumed runs; each line's cases and the edge of each number of days; owner-only pages; an order number written three ways.
- `scripts/connection-agents-razorpay-db-tests.mts`: the update on a real Postgres with every migration. It must not run as root.

## Not checked

- The page that reads Razorpay again was seen only when it was refused. The other screens were looked at in a browser on a made-up shop, at phone size.
- No request was ever sent to Razorpay. Field names come from its public pages (addresses in the code).

## Only a real account can tell

- **How a Shopify order is written at Razorpay. This is unverified.** If it is none of the places above, 21 cannot name the order, 22 says nothing, and 20 counts payments instead of orders. A shop that also sells elsewhere through Razorpay could have the same short number twice.
- Whether the amount sent always equals payments less fees and refunds. Any difference is shown as "for other reasons, see Razorpay".
- Whether the time to answer a bank is the end of that day. The page shows the exact time.

## Where it differs from the drawings

- **No customer is called "she" or "her".** 19 says "Says it is paid?", and 22 "The customer has not had the money back."
- **19:** the invoice number is shown without the customer's name, as the base's rule says. Payments are "of this amount", not "this invoice". An owner or admin can read Razorpay again with one tap; staff cannot, as on the Razorpay screen.
- **20:** "Sent to your bank", not "Reached": only the bank knows it arrived. "Payments" replaces "orders" when a payment names no order.
- **21:** the bill's number and date show only when the sale was recorded from the online order. No "with proof" for the delivery: no courier file is kept. The proof is copied, not downloaded.
- **22:** no date beside "Shopify says", because Threadflo does not store one. Razorpay gives the day a refund was asked for, not the day it failed, so the line says "Refund of 29 Dec failed". While one is waiting, the note says to look in Razorpay before sending it again, so nobody is refunded twice.
