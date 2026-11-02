# Threadflo complete design review

This branch adds an isolated, clickable review across Purchase, Production, Sales, Masters, More and desktop Bridge. It follows the Purchase V7 / Production V3 component language and the questionnaire’s 15 FINAL VISUAL boards. All business examples and connection states are fictional.

## Open locally

```sh
npm run dev:design-review
```

Open http://127.0.0.1:3105/design-review. The command prepares the local source-invoice fixtures and PDF.js modules, then starts a separate Next build directory on port 3105. Use More → Connections to generate a code, then open the desktop Bridge and enter that code. On a larger display, the small review control switches the operational app between phone and wide layouts.

Branch: `codex/complete-visual-redesign`.
Checkout: `/Users/maadhavangupta/.codex/worktrees/complete-visual-redesign/threadflo`.

The route requires both development mode and `THREADFLO_DESIGN_REVIEW=1`. Production builds cannot expose the review route through this exception. The review layout does not mount AuthProvider, OSStoreProvider, production API clients or a native Bridge adapter. No migration, credential change, deployment, merge, live Tally posting or physical print request is part of this work.

## Implementation

- `components/design-review/tokens.css` owns the approved palette. The shared components implement the measured 60 px header, compact bordered cards, 44 px main actions, sticky totals, four-item navigation and native-dialog sheets. Desktop sheets become drawers.
- `components/design-review/domain.ts` validates local confirmations before saving a new state. Stable action keys prevent repeated confirmation, while a stored revision check rejects an already-stale tab. Monetary values are integer paise. Financial documents keep their issued party, code, price and tax snapshots.
- `components/design-review/store.tsx` keeps records and drafts in browser localStorage, with original uploaded image/video/audio/PDF bytes in IndexedDB. Failure to save is visible. Sheets preserve the current editor; navigation stores scroll positions and persistent form drafts.
- `components/design-review/documents.ts` generates an A4 demo invoice from the confirmed snapshot and renders independent PNG pages from that exact PDF. Sharing feature-detects native file support and offers individual downloads. Uploaded video bytes remain video files.
- `components/bridge/bridge.css`, `components/bridge/desktop/desktop.css` and the Electron renderer use the same warm palette and operational typography. Native adapter, preload security, Rust sidecar, Tally and printing code are retained.

The later Sharing & Tally contract explicitly supersedes More M04’s old manual export wording. Recorded purchases queue one local accounting event automatically. A later physical receipt does not queue another supplier bill. Nothing in the review is labelled as a verified live Tally posting.

## Try the connected flows

1. Purchase → New purchase → fictional two-page invoice → Review invoice. Edit supplier, source lines, quantities, line photos, colour quantities and taxes in place. Confirm, open Share, and compare the independent original pages with the receiving record. Open PUR-1043 to receive its remaining quantities.
2. Production → Production Orders → a PRD, or create one from a pending SO. Create a Job Issue for one karigar, select PRDs, enter partial quantities and add actual materials. Receive against the original issue, reconcile material quantities and add finished or intermediate outputs. Godown Transfer remains the third root tab.
3. Sales → product gallery → actual variant → cart → one checkout. Customer selection preserves Retail/Wholesale and a fresh shopping occasion. Invoice checkout allocates selling-price cohorts FIFO; changing a transaction rate leaves the master unchanged. Custom items in an empty cart lead to SO checkout. SO work uses quantity groups and versioned attachments; customer-owned garment intake uses custody, not owned stock.
4. Open a confirmed invoice → Return / Adjust. A physical return adds the original variant quantity once; an amount correction changes the linked account without stock. The original invoice remains intact. Later collections and courier references are contextual.
5. More → Masters. Add a fully coded item with zero stock, inspect receipt prices, choose all unsold versus one receipt for a preset-price change, and use linked customer/supplier/karigar records. Karigar Active Work remains separate from Account. Combined slips retain their original issues.
6. More → Codes & Names. Reorder blocks, add a named field or fixed text, inspect the live preview, and maintain shared product types and designer codes. A saved rule affects new designs. Required code fields block saving an incomplete new master.
7. Generate a pairing code in More, enter it in desktop Bridge, then review Printers & Queue and ERP & Accounting. Verify the fictional company and identities through the single setup shell. Diagnostics remain nested under the company’s connection details, and uncertain printing outcomes block blind retries.

## Verification

```sh
npm run test:design-review
npx tsc -p tsconfig.design-review.json
npx eslint components/design-review app/design-review --ext .ts,.tsx
node scripts/design-review-browser-tests.cjs
node scripts/design-review-focused-tests.cjs
node scripts/design-review-gallery.cjs
npm --prefix bridge-desktop run build
npm --prefix bridge-desktop test
```

The browser script uses the repository’s installed Chromium by default. Set `REVIEW_BROWSER_PATH` for another installation and `REVIEW_BASE_URL` for another preview port. It records runtime errors, external request origins, functional assertions and screenshot filenames in `browser-results.json`.

See `SCREEN-MAP.md` for retained, merged and removed screens, `references/` for the original prototypes and all approved boards, and `screenshots/` for the implemented states. `index.html` is the local screenshot gallery.

## Limits and integration work

This is a frontend review harness. Its local ledger is not a replacement for the production inventory or accounting authority. It is not secure multi-user synchronization: localStorage revision checking detects stale previews, but does not provide a server transaction or a multi-tab atomic lock.

- Live invoice OCR, durable cloud media, statutory tax/HSN determination, financial-year numbering, e-invoice/e-way registration, Tally company discovery/posting/reconciliation, native printer discovery and verified physical output require the existing production integrations. The review uses explicit fictional states and does not simulate successful external delivery.
- The A4 invoice uses illustrative tax classifications and a declared Maharashtra place-of-supply default. Full statutory document eligibility, reverse charge, UTGST/cess, legally permitted invoice cancellation and jurisdiction rules need validated business configuration. It uses Latin PDF fonts; production multilingual font embedding is still required.
- Customer account receipts and SO advances are exercised locally. Full multi-invoice receipt allocation, supplier settlements, approval of karigar charges, spend/refund of customer credit, exchange cross-allocation and final advance settlement after cancellation remain in the existing ledger integration. A selection such as “refund payable” records intent; it does not pay money.
- Customer garment intake and job custody are represented. Final collection handover to the customer and complete production instruction-change alerts across issued work need further connected implementation. Existing issue instructions are preserved rather than overwritten.
- Current code rules are separate for Purchased and Finished groups. Multiple independently scoped rules by product type, reviewed recoding/import aliases and server sequence allocation are production work. The review preserves a rule snapshot on newly saved items and uses stable shared reference codes.
- Browser camera access depends on permission and decoder support. Manual exact-code lookup and original file upload remain available. Actual camera hardware, microphone capture and mobile OS file-share targets need physical-device validation. Audio files can be attached; recording voice in the app is not implemented.
- Uploaded media persists in IndexedDB, but a complete editable demo export/import bundle and a cross-browser draft/media transfer tool are not implemented. Browser storage is limited; use fictional files up to 50 MB each. Basic business exports and Users & Permissions are intentionally deferred by the pilot agreement.
- The native Bridge styles compile and retain their existing logic. Windows physical printing, the Rust executable and a real accounting-company backup were not exercised on this macOS host.

This managed checkout contains only the redesign. Unrelated changes remain in the original shared checkout on its other branch.
