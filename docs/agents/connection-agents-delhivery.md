# Delhivery: follow the parcels, check the files (17 and 18)

Status: **proposed, built for review, off for everyone.** Base and rules: `docs/agents/connection-agents.md`. Nothing is released, and `supabase/migrations/20270101130000_delhivery_reading.sql` is not applied anywhere.

## The reading

- `lib/integrations/providers/delhivery.ts` can build one request only: read tracking, for 1 to 50 waybills. The saved token could also book parcels, so this file is the only guard. A test proves there is one address, one method and one place that asks.
- `readDelhiveryParcels(businessId)` in `lib/server/connection-agents/readers/delhivery.ts` reads one business. It does nothing unless an agent that lives on Delhivery (10, 11, 12, 17 or 18) is released and on. "Read again now" calls it, and the one timer, twice an hour. A shop whose token Delhivery refused is left alone until the owner pastes a new one.
- Waybill numbers come from sent orders in Shopify of the last 90 days (`channel_orders.tracking`, filled by another branch), and from staff. Numbers booked through Shiprocket are left to Shiprocket.
- It asks about unfinished parcels only, in groups of 50, at most 10 calls and about 45 seconds a run. New numbers go first, then the ones left alone the longest.
- `last_read_at` and `last_read_summary.parcels.upTo` are set to when the run began, and only after the whole list was asked about: 11 counts its days up to there. With more than 500 unfinished parcels one run is not the whole list, so neither moves. Each parcel then counts only to when it was itself asked about.
- The receiver's name, phone number and address are dropped inside the provider file. So is Delhivery's "reference", which can hold a phone number. A failed delivery's reason loses the receiver's own words, e-mail addresses and any six digits or more, and is cut to 120 characters. What remains was typed by a person, so a name the answer does not give elsewhere could still be in it.
- Disconnecting also removes the parcels, and the payouts kept on them. The disconnect sheet says so while something is released.

## 17 · Follow parcels

- **Says**, on a sent online order: "Parcel", with the waybill, what Delhivery says and its last scan. With no number known: one line, and "Add".
- **Add the waybill** (`/sales/orders/online/waybill`): staff type it, or press Scan, which reuses the app's scanner. A number already on another order is refused. Where the parcel is shows after the next reading.
- **Never** books, cancels or changes a parcel. It stays silent when Shopify names another courier or the parcel was booked through Shiprocket.
- **Says nothing twice.** What "Orders that need you" and agents 10 to 12 already say of the order's one parcel is left out here: the state, the tries, the last scan. The last place stays, as "Last at".
- No starting numbers.

## 18 · Payout file (owner and admin)

- **Says**: how many parcels and how much; delivered cash-on-delivery parcels not in it; parcels paid a different amount from what Delhivery said it would collect; how many match their orders.
- **Needs** a waybill, an amount for each parcel and a paid date. The date may stand once above the list. A missing column is named and nothing is kept. "Remittance Amount" is the whole payout on Delhivery's page, so it is never used for one parcel.
- **Keeps** waybill, date, reference and amount, on parcels that belong to the shop. **Never** marks an order paid.
- No starting numbers.

## 18 · Weight claim file (owner and admin)

- **Says**: parcels charged above the weight the shop entered, and how many were left out as too old, not delivered yet or unreadable. It gives a file to download.
- **Keeps** nothing from the file. **Never** sends the claim.
- 30 days after delivery, and 3,000 rows in a file, are Delhivery's published rules, so they are not settings.
- The delivery day comes from the file, or from a parcel Threadflo follows. With neither, the parcel stays in the list, marked "delivery day not known".
- Weights with no unit are read as grams only when they are whole numbers from 20 up. Otherwise the page says the unit is missing.

## Where this differs from the drawing

- **Packed weight and box size.** The drawing says they are "the ones you typed for each item". Threadflo keeps neither. The weight the shop entered when booking is used, and the box is left empty unless the file gives it. Delhivery refuses a claim below the entered weight.
- **Ready to upload.** Delhivery's bulk upload wants its own blank file, with no column renamed, added or removed. Its headings are behind sign-in, so ours are our own. The page tells the shop to copy the columns over if they differ.
- **Scan** is on the page that "Add" opens, not on the order itself.
- "Paid a different amount" is added.

## The database update

Additive, one function replaced. In the base, a waybill typed at noon could never take news from before noon, so a parcel already delivered stayed "unknown" for good. The first news is now always taken, for both couriers. No other update changes `record_courier_parcels`; a test holds that.

## Checked

- `scripts/connection-agents-delhivery-tests.mts`: 18 tests with a made-up Delhivery and database.
- `scripts/connection-agents-delhivery-db-tests.mts`: 4 checks on a real Postgres 16 with every migration. It must not run as root.
- `scripts/connection-agents-all-tests.mts`: this reader, and what 10, 11 and 12 then say of its parcels.

## Not checked

- The scanner was never tried on a parcel label or a real phone.
- No real Delhivery account, answer or file was ever seen.

Sources read on 1 January 2027: Delhivery's help pages for [weights](https://help.delhivery.com/docs/weight-reconciliation), [claims](https://help.delhivery.com/docs/billing-b2c) and [payouts](https://help.delhivery.com/docs/cod-remittance), and its older developer pages for the [answer](https://delhivery-express-api-doc.readme.io/reference/testtrack-order), [statuses](https://delhivery-express-api-doc.readme.io/reference/prepaid-and-cod-shipments) and [pickups](https://delhivery-express-api-doc.readme.io/reference/reverse-pickups). Its current developer portal showed no text.

## Only a real account can confirm

- That the answer still has the fields and statuses of the older pages, and how "lost" is written.
- That times are India time. They come with no zone.
- That a parcel "Pending" after it went out means a failed try. Delhivery's pages do not say so; this is our reading.
- That 50 waybills in one call is still allowed. It is from the repository's earlier research, not from a page that could be opened now.
- What Delhivery answers when it knows none of the numbers.
- The headings of both files, whether they are CSV, and the headings of the blank claim file. Excel files are refused with a message.
