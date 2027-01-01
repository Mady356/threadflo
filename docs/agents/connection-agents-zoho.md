# Zoho Books: three agents (23 to 25)

Status: **proposed, built for review, off for everyone.** Read `connection-agents.md` first. Needs the database update `20270101150000_books_reading` (proposed, not applied anywhere) after the base's own. Nothing was tried on a real Zoho account.

## The reading

`readBooks(business)` in `lib/server/connection-agents/books-reader.ts` is the one function to call. It runs when an owner or admin presses **Test connection** on the Zoho Books screen, the only refresh that screen has, and from the one timer. It reads nothing unless one of the three is released, on and connected. That button's answer does not change, and a reading that fails does not change it either.

- **What it may ask** is listed at the top of `providers/zoho-books/books-reads.ts`: seven requests, all reads, no new permission. It goes through the existing client, so the write lock stands in front of it.
- **Starting limits:** 20 calls a reading, 200 a day, 25 seconds, one minute between two readings a person asks for. The timer leaves three hours, so it uses at most 160 of the 200 and leaves the rest for a person. Zoho allows 100 a minute and as few as 1,000 a day. What does not fit waits for the next reading, which goes on from the same place.
- **How far back:** invoices and bills changed in the last 180 days the first time, then what changed since, with a week read over again. Bank lines: 90 days, the newest 600.
- **Kept** in the accounting store that already exists (`accounting_financial_cache`), under kinds of its own: amounts, dates, states, Zoho's ids and document numbers. No name, e-mail address, phone number or account number.
- **A bank line's words:** a bank's description often holds the payer's name, and no rule can tell a name from another word. So only words on a short list are kept (NEFT, UPI, Razorpay, Shiprocket, settlement and so on), and no digits at all. This is stricter than cutting to 120 characters and removing long numbers. A bank reference Razorpay or a courier already gave is recognised while reading and kept.

**Which Zoho record is which of ours:** a link the shop reviewed or a posting made; or Threadflo's own reference on it; or the same number on the same date with only one such record here. A supplier's bill number counts only when that supplier is linked too. Anything else is dropped. So agent 25 says little until suppliers or bills are linked under Zoho setup.

## What each says

| # | Where | What it says | What it never does | Starting numbers |
|---|---|---|---|---|
| 23 | Invoice record | "Zoho Books says paid · ₹20,000 on 28 Dec · still open here · Check", in place of the payment reminder. Check opens Record payment. Also "Still open in Zoho Books" and "Totals differ" | Marks nothing paid, here or there | none |
| 24 | Its own list, owners and admins | Each bank line Zoho has not matched, and the courier's payout or Razorpay settlement it is, to the paisa. Each explained line opens its orders, with a list to copy | Matches nothing | payout and line at most 3 days apart; lines from the last 90 days. The shop can change both |
| 25 | Supplier details, owners and admins | "PUR-1042 is ₹8,840 there, ₹9,240 here", or "is paid there 12 Dec, ₹9,240 due here". Several bills: one row and a list | Changes no bill | none |

**When they stay silent.** 23: when a payment was recorded here after Zoho was last read, or a return or correction explains the total. 24: when a sum is off by anything, a fee or an amount is not known, two lines fit one payout, or two payouts fit one line with no bank reference to settle it. Where a payout amount is stored (Delhivery's payout file gives one), it counts. Shiprocket gives none, so the amounts to collect are added up; if it took charges out of the payout, the sum will not fit and the line stays unexplained. 25: when a return or correction explains the total.

**"In the books"** on an online order says what Zoho holds for the sale staff recorded from that order: "Invoice INV-204, paid 28 Dec". It needs 23 on, because only 23 has invoices read. Without such a sale, or for a store the person may not see, there is no line.

24 also starts the Shiprocket and Razorpay readers, where those are connected, so that their payouts are there to explain a line.

## Different from the drawing

- The list says "3 not matched" where the drawing says "3 not explained", because Threadflo may explain some of them.
- "Money in the bank that Zoho Books has not matched" became "Bank lines that…": a line can also be money that went out.
- A line's page shows up to 50 orders, not 3. "And 6 more" appears only past that.
- The note reads "Match it in Zoho Books", for one line.

## How it was checked

`scripts/connection-agents-zoho-tests.mts` (made-up Zoho and database) and `scripts/connection-agents-zoho-db-tests.mts` (real Postgres, every migration; it must not run as root). The screens were looked at in a browser on a made-up shop, at phone size. **Not checked:** anything on a real Zoho account.

## What only a real account can confirm

- Field names are from Zoho's public pages. The payments list is written `customer_payments` in Zoho's sample and `customerpayments` in our older code: both are read.
- Zoho's page does not say what "debit" and "credit" mean on a bank line. So money in or out is stored only when Zoho states the kind of line or the amount is negative; otherwise it is "not known", and a payout can still explain it.
- `date_start` on customer payments and `sort_order` on invoices are not on Zoho's pages. They are sent, and nothing depends on them.
- Whether a payment counts as a change to its invoice. Invoices that newer payments name are asked for one at a time in case it does not.
- Whether Razorpay's bank reference appears in the bank's words.
- Turning one off stops its reading and its lines. What was read stays in Threadflo, as the Zoho screen already says of a disconnect.
