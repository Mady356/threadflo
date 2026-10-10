# Universal sharing

> Threadflo manages the work. WhatsApp carries the conversation.

Every record shares through **one** sheet (`components/share/ShareSheet.tsx`):
open record → **Share** → (choose if there's a real choice) → **Share** → the
phone's share sheet → WhatsApp (or any app) → pick the chat → Send.

Threadflo never sends messages, never picks a recipient and never claims
delivery. "Shared" means the device's share sheet accepted the handoff.

**Status:** implemented and tested locally (Chromium, mobile and desktop
viewports, real generated files). **Not verified on physical iPhone/Android
phones** — see [Device behaviour](#device-behaviour). Not deployed.

## What changed

- **Communications removed from the app.** The More row, inbox, contacts,
  automations, WhatsApp setup and the Production WhatsApp badges/panel are
  gone. `/more/communications/*` redirects to More. Kept, dormant: the
  `lib/communications` services, its APIs, migration `055_communications.sql`
  and any history. No live automation existed (the Communications branch was
  never deployed; no WhatsApp credentials are configured), so nothing
  operational was switched off. The Production hook still calls Communications
  after a commit but does nothing without an active connection.
- **One share layer** used by Purchase, Product, Production and Sales.

## Design

| Piece | Where |
|---|---|
| Types (`ShareRequest`, `ShareOption`, `SharePayload`, `ShareOutcome`) | `lib/share/types.ts` |
| Who may export what (one table for server and UI) | `lib/share/policy.ts` |
| Native share, capability detection, download/copy/WhatsApp-text fallbacks | `lib/share/native.ts` |
| The sheet + `ShareButton` | `components/share/ShareSheet.tsx`, `share.css` |
| Server authority + audit (`POST /api/share/authorize`) | `lib/server/share/access.ts`, `app/api/share/authorize` |
| Job slip PDF (`GET /api/share/production/jobs/[id]/slip`) | `lib/server/share/job-slip.ts` |
| Adapters | `lib/share/adapters/{purchase,product,production,sale}.ts` |

An adapter says what a record can share and how to prepare it:

```ts
type ShareAdapter = {
  request: { sourceType; sourceId };        // the real record
  title; subtitle?;
  options: ShareOption[];                   // e.g. original invoice, generated record, photos, link
  prepare(selection, signal): Promise<SharePayload & { format }>;
};
```

Flow inside the sheet:

1. `POST /api/share/authorize` (phase `prepared`) — server checks the user, the
   record's business, and the share permission for that format; refuses
   otherwise. Audited in `activity_log` (`share.prepared`).
2. `prepare()` builds the files **before** the final tap (status "Preparing…").
3. The **Share** tap calls `navigator.share` synchronously — no awaits in
   between — so browsers keep the user activation.
4. The outcome is audited (`share.handoff`: shared / cancelled / downloaded /
   failed). No recipient, no delivery status.

The sheet never navigates; the record underneath (and any unsaved edits) stays
as it was.

### Adapters

| Source | Options | Notes |
|---|---|---|
| **Purchase** | Supplier invoice (original) · Threadflo purchase record (PDF) · Item photos · Link | Original = the exact stored pages from `h.capture_pages`, in order, via the authorised `/api/capture/assets/[id]` route; offered only when **every** page is stored ("still uploading" otherwise). The generated PDF reuses `preparePurchaseShare`, now titled "Purchase record" with Posted/Received/Draft and "not the supplier's original", named `Threadflo-purchase-….pdf`. |
| **Product** (passport) | Photos (choose) · Product details · Stock summary | Selected stored originals only, each fetched once (cached while the sheet is open), through the profile-bound photo route (60-second signed redirect). Details state only **reviewed** attributes from a safe list — never AI suggestions, costs, supplier data or margins. Stock summary counts *available* pieces (reserved/held/customer-owned excluded). No analysis, no profile change. No price: products have no selling-price field. |
| **Production** | Job issue slip (PDF) · Link | Server-generated A5 PDF from the recorded job via Production's own authorised `productionJobDetail`: shop, branch, job no., worker, issue/due dates, work, items/codes, quantities, materials vs. expected output for transformation jobs, instructions, up to 4 reference photos, rate ("to be agreed" when not agreed), signature line, QR of the job reference, "Revision n · Generated …" footer. Excludes internal notes, costs, payments, other workers. **Print** opens the same PDF inline; **Share** sends it. Neither records anything. |
| **Sales** | Customer invoice (PDF) · Link | Built from the sale's stored lines and totals (never re-priced). Excludes internal notes, accounting refs, salesperson. Draft sales have no invoice. Applies to voucher sales (`/r/[id]`); Sales v3 visit receipts are not adapted yet. |

### Files vs links

- **File**: a copy leaves Threadflo; it can be forwarded; it can't be revoked.
- **Link**: `/r/[id]` or `/production?job=` — opens only for signed-in people
  with access (tested: anonymous → login). No public or guest links.

### Permissions (`lib/share/policy.ts`)

| Source | Needs one of | Viewer |
|---|---|---|
| Purchase | `purchase_entry`, `review_invoice`, `invoice_review` | ✗ |
| Sale | `sales_entry`, `checkout` | ✗ |
| Production job | `print_issue_slip` | ✗ |
| Product | `browse_sale_products`, `item_master_edit`, `show_similar_products` | ✗ |
| Stock | `scan_product`, `browse_sale_products`, `item_master_edit` | ✗ |
| Report | `view_analytics` | ✗ |

The UI hides Share where a role can't use it; the server enforces it.

## Device behaviour

| Case | Behaviour |
|---|---|
| Web Share with files supported (Android Chrome, iOS Safari 15+) | **Share** opens the OS sheet with the real file(s). |
| Files + message | Combined only if `navigator.canShare({files, text})` says so; WhatsApp may still drop the text. If the text didn't go, the sheet says so and offers Copy / WhatsApp message. |
| Text/link only | OS share sheet, or "WhatsApp text" (`wa.me/?text=`, text only — never attaches files). |
| Not supported (most desktop browsers, insecure http) | Main action becomes **Download** (named files); Copy link stays. Desktop note: "This browser can't hand files to WhatsApp…". |
| Cancel | Sheet stays open quietly; nothing recorded as shared. |
| Preparation fails | Message + **Try again**; choice and message kept. |
| Large | 45 MB bundle limit; very large product originals fall back to the stored display version. |

**Not verified on physical phones** (none were available to this session).
Remaining manual checks: one PDF, one image, two images, text+link, choosing
WhatsApp, cancel, an app without share support, a failed preparation, a large
file — on a real Android Chrome and iOS Safari, and inside the installed PWA.

## Tests

```bash
npm run test:share           # server: slip content/exclusions, no side effects, auth, tenant, audit, adapters
node scripts/share-browser-tests.mjs production <base> <token>   # against npm run dev:comms
node scripts/share-browser-tests.mjs local <base>                # against npm run dev:test
node scripts/share-browser-tests.mjs product <base>              # against the passport fixture server
```

The browser tests replace `navigator.share` with a recorder: they prove which
files/names/types/text Threadflo hands over, not what WhatsApp does with them.
Screenshots: `docs/sharing/screenshots/`.

## Gaps

- Intelligence reports have no existing export; no report adapter (by design — add with a report export task).
- Sales v3 (visit) receipts, purchase returns, transfers and other voucher types still use the older record sheet (PDF print link + record link).
- Printing goes through the browser/OS print dialog. Threadflo Bridge document printing isn't implemented yet (labels only).
- No cached PDFs: slips/invoices are generated per share (fast for these sizes); add caching keyed by record revision if needed.

## Adding a source

1. Add a rule in `policy.ts` (and the table in `access.ts` if it maps to a tenant table).
2. Write `lib/share/adapters/<source>.ts` returning a `ShareAdapter`; serve
   private files from an authorised route, never a public URL.
3. Put `<ShareButton adapter={() => …} />` in the record's header (use
   `className="sh-icon"` for icon headers).
