---
id: infra:threadflo
name: Threadflo
part: App
parent: none
status: draft
revision: 7be5fa983eddd70ff8f8136cf6f802d49313f7834a28f9bc25a63fbb3624c472
---
> Draft written on 2026-12-20 from `PRODUCT.md`, the Living Map and `docs/architecture/hq-one-hq.md`. Not founder-approved.

This is the Threadflo manifesto. It says who the product is for, what it promises and what "achieved" means. Every Living Map item has its own manifesto in this folder, in the same shape. An agent judges an item against its manifesto, and a founder decides whether that verdict becomes the item's rating.

## Purpose

Let staff record work as it happens so the owner can trace every piece, every handoff and every balance. threadflo replaces notebooks, WhatsApp photos, paper job slips and disconnected accounting entry with one place where every operation is recorded on a phone. (Sources: the Threadflo goal in `lib/living-map/journeys.ts`; `PRODUCT.md`, Product Purpose.)

## Who it serves

Indian textile and fashion businesses: stores, workshops and boutiques. Shop owners are the customers. Their staff are the primary users. (Source: `PRODUCT.md`, Users.)

- Owner or admin: oversees daily operations, reviews Intelligence, manages access.
- Purchase and warehouse staff: photograph supplier invoices, set up items, receive stock, transfer between godowns.
- Production manager: issues and receives job work to karigars, tailors, dyers and finishers.
- Sales staff: browse sellable items, build carts, raise sale invoices and returns. They never see supplier cost, production rates or margins.

Karigars, suppliers and customers are recorded as people. They do not log in.

## Done means

1. D1: Follow a piece from its supplier through job work, stock, sale and return.
2. D2: Reconcile stock, customer credit and the amount due to the supplier.
3. D3: Match accounting entries to their source documents.

## How to check

Follow one piece from the supplier to a customer and back. Can the owner explain both the stock count and the money owed?

Next check recorded in the Living Map: Prove that each document also reaches a test accounting company and that the balances agree.

## Out of scope

- A messaging platform, or separate portals or inboxes for workers or customers. (`PRODUCT.md`, Brand Commitments.)
- Changing the books silently. Tally remains the books of record and amendments wait for review. (`PRODUCT.md`, Positioning.)
- Native iOS and Android apps. They are planned after the web app. (`PRODUCT.md`, Platform.)
- The parts of the map. Each has its own manifesto and is judged there: Purchase, Production, Sales, More, and the items under Intelligence, Agents, Technologies and Integrations.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): In a hosted synthetic walkthrough, three pieces were received, one went through production, one sold and one came back. The final count matched the Sales picker.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Reconciliation with a connected accounting company is still unverified.
- 2026-12-20 · `PRODUCT.md`, Evidence on Hand: no real customer testimonials, metrics, pricing or case studies exist.

## Principles

The product must hold these. Each is copied from the file named after it.

1. Record at the moment of work. Every flow must be finishable one-handed on a phone, mid-task. (`PRODUCT.md`, Product Principles 1.)
2. The item is the center. Every form writes into a Product Passport; nothing becomes a disconnected page. (`PRODUCT.md`, Product Principles 2.)
3. Show what was inferred. OCR and autofill are always visible, with confidence, and corrections are logged. (`PRODUCT.md`, Product Principles 3.)
4. Right fields for the right person. Function access decides what each role sees; cost and margin never leak to sales. (`PRODUCT.md`, Product Principles 4.)
5. The books stay trustworthy. No silent changes to accounting; amendments wait for review. (`PRODUCT.md`, Product Principles 5.)
6. A rating is labelled Suggested until a founder approves it. A suggestion is never converted into an approval. (`docs/architecture/hq-one-hq.md`, Rules 1.)
7. An integration shows its connection status before its rating. (`docs/architecture/hq-one-hq.md`, Rules 2.)
8. Nothing runs without a founder's approval, except a small improvement HQ starts itself while a founder allows that. (`docs/architecture/hq-one-hq.md`, Rules 4.)

## What achieved means

Threadflo is achieved when D1, D2 and D3 above are each met, with evidence a founder can open. The principles are not numbered criteria. How a broken principle changes a verdict is not decided here; a founder writes that rule.

## How item manifestos roll up

- Every map item has one manifesto at `docs/manifesto/<kind>/<name>.md`, for example `docs/manifesto/module/purchase.md` for `module:purchase`. This file is the manifesto of the map's root.
- An item is judged only against its own manifesto. Its parts are judged against theirs.
- HQ counts items as Achieved, Not yet or Not judged from the latest verdicts. The counts are shown beside founder-approved ratings and never replace them.
- Whether Threadflo as a whole needs every item achieved is not decided here. Until a founder writes that rule, only D1 to D3 decide this manifesto.

## Editing a manifesto

- Edit the file and open a pull request. A founder approves a manifesto by merging a pull request that sets `status: approved`.
- Keep the six sections in order. Give each criterion under "Done means" its own line and a stable id: `1. D1: text`. Keep an id when you reword its criterion, and never reuse a removed id.
- Then run `npm run manifesto`. It refreshes `lib/living-map/manifesto-bundle.json`, which is how HQ reads these files. It never rewrites a file that is approved or that someone edited.
- A verdict belongs to one revision of a manifesto. Editing the body makes earlier verdicts stale.
