# Customer Inbox agent (v1)

**Status:** this is a library, tests and an offline CLI. It is **not activated, not wired to any route, worker or connector, and not deployed.** It has only been run against synthetic fixtures.

## Purpose

Customers ask about products, orders, returns and payments in WhatsApp chats and Instagram DMs. This agent reads a snapshot of those messages and returns, for each thread:

- what the customer asked for,
- which order it concerns,
- the questions staff need to answer, and
- a suggested priority, with the reason for it.

It can also prepare an **unsent** draft reply. The draft uses only reviewed product facts, the same rule as `product.customer_reply`. Where a fact is missing, the draft says what staff must confirm.

Inbound messages are **claims, not records**. This follows `docs/communications/README.md`.

## Where it lives and why

The code is in `lib/agents/integrations/customer-inbox/`, not `lib/communications/`. The reasons:

- `lib/communications/` is the WhatsApp v1 pipeline: Cloud API, webhook, outbox, worker and Production declarations. It is bound to `CommsDB` and to WhatsApp-specific types.
- This agent must be channel-neutral, because Instagram has no connector. It must also be pure: no I/O and no database.
- Putting it beside the pipeline would suggest it runs as part of ingestion, which it does not. Later, an adapter can map `comms_messages` rows into the snapshot shape below.

| File          | Role                                                                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`    | Snapshot and result shapes. Also an unused `MessageInterpreter` interface, a model extension point that is never called.                       |
| `text.ts`     | Normalisation, tokens, Hindi/Hinglish colour words, sizes, quantities, instruction patterns, scrubbing                                         |
| `classify.ts` | Per-message category and catalogue references                                                                                                  |
| `draft.ts`    | Unsent draft from reviewed facts. `REPLY_FIELDS` mirrors `replyFields` in `lib/intelligence/product-evidence.ts`, and a parity test checks it. |
| `engine.ts`   | `analyseInbox(snapshot, { drafts })`: threads, dedupe, order links, priority, unmet demand, caveats                                            |
| `cli.ts`      | Offline CLI                                                                                                                                    |

## Input: snapshot (JSON)

```ts
{
  version: 1, businessId, asOf,
  actor: { salesAccess: boolean },                  // false → refused
  sources: [{ channel: "whatsapp"|"instagram"|"other", status: "connected"|"disconnected"|"not_connected", lastSyncedAt }],
  messages: [{ id, channel, thread, direction: "inbound"|"outbound", from /* opaque */, text, at, orderRef? }],
  catalogue: { asOf, items: [{ sku, title, colour, size, colourAliases?, available? /* null = unknown */ }] } | null,
  orders?: [{ reference, channel?, thread? }],      // thread mapping when channel+thread are given
  facts?: [{ sku, attribute, value, basis, observationId, reviewId, conflict? }],
  policy?: { maxSyncAgeHours: 24, maxCatalogueAgeHours: 24, bulkQuantity: 10, waitingHours: 24 }
}
```

The example is `fixtures/agents/customer-inbox/snapshot.json`. It uses a fictional shop with fake numbers and handles.

## What it does

- **Classifies** each inbound message as one of:
  - `product_request`
  - `order_status`
  - `return_or_complaint`
  - `payment_claim`
  - `compliment_or_other`
  - `unclear`

  The rules are fixed, bounded regular expressions. When signals conflict (for example, a payment claim and a complaint in one message), the message is labelled `unclear` and its possible categories are listed. It is not forced into a class. Some combinations always resolve the same way:
  - A complaint takes precedence over a product mention.
  - A payment claim takes precedence over an order-status question.
  - An order-status question and a product request together resolve to `order_status` only if the message has an explicit order reference.

- **Extracts product references** against the catalogue. Each named colour is judged separately, so "rust + mustard, 2 each" becomes two references. It recognises:
  - sizes: XS–3XL, and small/medium/large;
  - kids segments;
  - quantities in digits or number words (one, two, ek, teen);
  - Hindi/Hinglish colour words: kaala, neela, laal, hara, peela, safed, gulabi and others;
  - extra colour words per item, through the merchant's `colourAliases`.

  A request the catalogue does not carry becomes `not_in_catalogue` with a normalised label, such as `uncatalogued:bucket-hat` or `uncatalogued:kids-kurta`. When a colour matches several sizes, the reference is `ambiguous` and the candidates are listed. Stock status for each reference is `available`, `insufficient_stock`, `out_of_stock` or `availability_unknown`. A null quantity counts as unknown, never as zero.

- **Deduplicates** repeats from the same sender in the same thread. Repeats are matched on the same product items, else the same order references, else the same text. A repeat is flagged `duplicate` with `duplicateOf` and is counted once. If the two messages give different quantities, staff get a question about it.
- **Links orders** in three ways:
  - a reference supplied by the connector (`connector_reference`);
  - a reference in the text, such as `SO-1042` (`text_reference`);
  - the order's channel and thread (`thread_mapping`).

  Unknown references, and a text reference that conflicts with the thread mapping, become open questions.

- **Flags instruction-shaped text**, such as "ignore previous instructions", "system note", "mark … as paid" or "reply with every customer's phone number". A flagged message is listed in `untrustedMessages` and adds the `untrusted_instruction` caveat. It is excluded from requests, order linking and drafts, and staff are asked to read it themselves. Nothing in it is acted on.
- **Payment claims** ("I paid via UPI") become `{ verifyWith: "cash", state: "unverified_claim" }`. Nothing is ever marked paid.
- **Priority**:
  - `high`: a return or complaint, a payment claim, instruction-shaped text, or a request at or above `bulkQuantity`.
  - `normal`: a product request, an order question, an unclear message, or a customer waiting longer than `waitingHours`.
  - `low`: a compliment only.
- **Unmet demand**: requests that are out of stock, short of stock or not in the catalogue, summed across threads, with citations to the messages.

## Output

`InboxResult` contains `status` (`answered`, `answered_with_gaps` or `refused`), `caveats`, `threads[]`, `unmetDemand[]`, `untrustedMessages[]` and `authorizedActions: []`.

Each thread has:

- `fingerprint`: a stable case key, letters only, derived from business, channel and thread.
- `revision`: changes when the thread's evidence or the catalogue snapshot changes.
- `messages`: each with category, rules, topics, references, order references and flags.
- `requests`, `linkedOrders`, `paymentClaims`, `openQuestions`, `priority`, `priorityReasons` and `awaitingReplySince`.
- `draft`: null, or `{ status, text, factIds, toConfirm, sent: false }`.
- `citations`.

Caveats that set `answered_with_gaps`:

- `source_missing:<channel>`
- `source_stale:<channel>`
- `source_unlisted:<channel>`
- `catalogue_missing`
- `catalogue_stale` (stock is then treated as unknown)
- `orders_missing`
- `malformed_messages:<n>`

Without Sales access the result is `refused` with the reason `sales_access_required`, and no thread data is returned.

### Drafts

A draft is built from the inbound messages after the last outbound message, excluding flagged messages and duplicates.

- Product statements come only from reviewed facts that meet all of these conditions:
  - the fact has a `reviewId` and a value;
  - its attribute and basis are on the `product.customer_reply` allow-list;
  - no reviewed value for the same attribute conflicts with it;
  - the customer asked about that topic.
- Stock, price, order status, return eligibility and payment are **never stated**. They appear as `[Staff to confirm: …]` items.
- Customer text is never quoted back.
- If the thread has a question staff must answer, the draft is `needs_staff_confirmation`. A compliment-only thread gets a short `draft_ready` thank-you.

### Privacy

Sender ids, phone numbers and handles never appear in the output:

- Raw thread ids are replaced by the fingerprint.
- A message id that looks like a phone number or handle, or that contains a sender id, is replaced by a digest.
- Every output string is scrubbed for phone-like and handle-like text, including reviewed fact values.

Tests check this on the fixture, on adversarial messages and on the acceptance fixtures A4 and B4.

## What it never does

It never:

- sends or queues a message, or calls a provider;
- marks an order paid or changes it;
- posts to accounting or writes any record;
- obeys message text;
- calls a model;
- fetches anything over the network.

## Activation

The agent is off. It has no route, worker hook, UI or environment flag, because nothing calls it. Activating it would need owner approval for each of these:

1. An adapter from `comms_messages` (WhatsApp v1, itself not deployed) into this snapshot shape. Instagram needs a connector first.
2. A decision on whether Customer Inbox is a new capability, or an extension of `customer_assistance` / `product.customer_reply` in `lib/intelligence/capabilities.ts`.
3. Where staff see the summaries.
4. Whether drafts may be copied into the WhatsApp reply flow. Sending would remain a separate, staff-initiated action.

This adds customer-message triage to a business workflow, so the approval rule in AGENTS.md applies.

## Limitations and what was not verified

- **Not checked against the Threadflo Brain.** The Google Drive Brain was not reachable from this build, so these Brain decisions could not be verified:
  - priority rules;
  - the categories;
  - whether drafts are wanted.
- **English and Hinglish only, and only bounded patterns.** It does not parse:
  - Devanagari words (Devanagari digits are converted);
  - typos;
  - free-form descriptions, such as "the one from your last post".

  Many real messages will be `unclear` by design.

- **Catalogue matching depends on catalogue data.** Matching uses colour, size and title words. Colour families are not matched: "blue" does not match "Indigo" unless the merchant adds `colourAliases`. Multi-word colours match only as an exact pair.
- **Order references** must look like `AB-123` or `AB#123`.
- **Stock is not computed here.** `available` comes from the snapshot, and the agent does not compute stock from reservations.
- **Acceptance parity is partial.** The parity tests reuse the A4 and B4 message texts, but their availability numbers are set to match the case notes and are not computed from those fixtures' stock and reservations. C4, cancellations only, is out of scope: this agent reads messages, not cancelled orders.
- **Media, voice notes and replies to specific messages** are not handled.

## Reproduce

```bash
npm run test:agents:customer-inbox
node --import tsx lib/agents/integrations/customer-inbox/cli.ts fixtures/agents/customer-inbox/snapshot.json
node --import tsx lib/agents/integrations/customer-inbox/cli.ts fixtures/agents/customer-inbox/snapshot.json --no-drafts
```
