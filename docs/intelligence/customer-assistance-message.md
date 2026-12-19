# Customer Assistance: help with one pasted message

Status: **design, implementation and offline tests only.** It is off: there is no route, UI, worker or connector. It has not been run against live data. It replaces the earlier Customer Inbox draft (#144). That draft conflicted with the Brain, as recorded in Brain 08 INT-AGT-008.

## Why it changed

The earlier draft read whole WhatsApp and Instagram threads. Three Brain rules rule that out:

- **INT-AGT-006 (Customer Assistance, staff-first).** Assistance works from the record already open in Ask or a product or order screen. It "should not require copying every message, an extra customer database … or ambient recording". Broad messaging automation is deferred.
- **INT-W01.** Needs Attention "should not become a generic chat inbox".
- **INT-RESEARCH-07.** Private messaging ingestion is excluded.

This version is an optional helper inside the approved Customer Assistance agent:

- A staff member pastes **one** message while a product or order is open.
- Nothing reads a channel, a thread or a sender.
- The message is not stored. The result carries a digest of it, never the text.
- The staff member sends any reply themselves, through the customer's usual channel.

## What it does

`assistWithMessage(input)` in `lib/intelligence/customer-assistance-message/engine.ts` takes these inputs:

- the pasted text
- the open record (`{ kind: "order", reference }` or `{ kind: "product", skus }`), if one is open
- a catalogue snapshot
- reviewed product facts
- optionally, the order references Sales knows

It returns:

- **Analysis.** The message is sorted into one of: product request, order status, return or complaint, payment claim, compliment or other, or `unclear` (listing the possible classes). The rules behind each are listed. Products are matched against the catalogue, including Hinglish colour words such as "neela" and "kaala". With a product open, "this" or "it" means that product. Its variants are narrowed by the size and colour mentioned; anything still ambiguous becomes a question.
- **Order.** The open order comes first. A different order named in the text becomes a question; it is never a switch. With no order open, a reference in the text is used only when Sales knows that order.
- **Payment claim.** "I paid" becomes an unverified claim for Cash to check. Nothing is ever marked paid.
- **Unmet requests.** Anything out of stock, short of stock or not in the catalogue. These are returned for staff to see and never saved. INT-EXP-003 keeps question capture optional.
- **Open questions** for staff, and a `needsStaff` flag.
- **A draft reply** built only from reviewed facts, using the same field and basis rule as `product.customer_reply` (a test checks this). Stock, price, order status, returns and payment always appear as "[Staff to confirm: …]". `sent` is always `false`.
- `stored: false` and `authorizedActions: []` on every result.

## What it never does

- Read a channel, thread or sender, or keep the message.
- Send a reply.
- Mark anything paid.
- Change an order, stock or any record.
- Follow instruction-shaped text. That text is flagged, links nothing and gets no draft.
- Show phone numbers or handles. They are removed from every output string.

## Abstaining

| Condition | Result |
| --- | --- |
| No Sales access | `refused` |
| Empty message | `refused` |
| No catalogue | `answered_with_gaps` with no product matches |
| Stale catalogue | Availability reported as unknown, never as zero |
| Order references can't be checked | `orders_unchecked` caveat |

## Activation

Off. Turning it on needs owner approval of four things:

- where it appears: Ask with the record open is the natural place
- one real recurring task to measure, as INT-AGT-006 asks: time to an accurate answer, correct next step, extra typing, repeat use
- the catalogue and fact sources it reads
- the wording of the drafts

## Limits

- English and Hinglish only, with fixed patterns. Many real messages will come out `unclear`, by design.
- No colour families: "blue" does not match "Indigo" unless the merchant adds it as an alias.
- No images or voice notes.
- Not yet connected to Ask. The open record and the catalogue are passed in by the caller.

## Reproduce

```sh
npm run -s test:intelligence:customer-message
node --import tsx lib/intelligence/customer-assistance-message/cli.ts fixtures/intelligence/customer-assistance-message/input.json
```
