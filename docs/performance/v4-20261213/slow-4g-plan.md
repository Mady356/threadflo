# Slow-4G cold open: bundle measurements and plan

Measured 18 December 2026 with `next build` (Next 15.5.29) on a local merge of #127, #130, #131, #122 and #121 onto
`claude/project-thread-p2nt95`. Nothing in this file has been implemented yet.

The sizes are bytes listed in `.next/app-build-manifest.json` for each route, gzipped at level 6. Source attribution
came from a second build with `productionBrowserSourceMaps`, made on my machine only: minified bytes per source module,
before gzip, where gzip leaves about 0.29 of them.
On Lighthouse slow 4G (1.6 Mbps, so about 200 KB/s, 150 ms RTT), every 100 KB of gzipped code costs about 0.5 s on the
wire, plus parse and execution time at 4× or 6× CPU.

## What a first-ever open downloads

| Screen | JavaScript (gz) | Stylesheets | Measured cold open, slow 4G (V4) |
|---|---|---|---|
| Sales (`/sales`) | 332 KB in 15 files | 19 files, 49 KB gz (273 KB raw) | 4.2–4.7 s to first results |
| Purchase entry (`/purchase/purchase-entry`) | 448 KB in 22 files | 13 files, 25 KB gz | 2.7–3.1 s |
| Production (`/production`) | 290 KB in 17 files | 10 files, 21 KB gz | 3.6–3.8 s |
| Scan (`/scan`) | 194 KB in 12 files | 1 file | n/a |
| Shared by every route | 106 KB (React, Next runtime, shared code) | | |

Static chunks are content-hashed and already cached with long immutable headers, which is why "reopen with code cached"
measures 0.65–1.03 s. The problem is only the first open of each module.

## Where the bytes go

- **Supabase browser client on every route, about 205 KB raw (about 60 KB gz).** `lib/auth.tsx` imports
  `createSupabaseBrowserClient` statically. That pulls in auth-js (98 KB), realtime-js (30 KB) plus phoenix (24 KB),
  storage-js (21 KB), postgrest-js (15 KB), supabase-js and ssr. The session check itself is the `/api/auth/me` server
  call. The browser client is used only for sign-in, sign-up, sign-out, the auth-state listener and signed photo uploads.
  Realtime is never used in the browser.
- **Sales loads screens nobody sees on open, about 160 KB raw (about 45 KB gz).** These are SalesCheckout (19 KB),
  IssuedInvoiceRecord (19), RecordInvoicePayment (17), InvoiceReview (14), ProductCodeScannerDialog (11), ShareSheet (10),
  InvoiceRegisterRecord (10), CustomerEditor (9), PaymentReceipt (9), SalesCheckoutEditors (8), IssuedReturnHistory (8),
  OrderInvoiceCheckout (7), SalesCheckoutRecovery (7), CheckoutCredit (6.5) and FulfilmentStockConflict (6).
  The opening screen is the catalogue. SalesWorkspace.tsx itself is 59 KB.
- **CustomerEditor pulls the whole More stylesheet (`more.css`, 59 KB raw) into Sales.** `sales-v2.css` is a single
  119 KB raw sheet.
- **Purchase entry carries the whole operational store:** `lib/os-store.tsx` (196 KB raw), `os-data.ts` (29 KB),
  VoucherForm (41 KB), OperationFlow (33 KB), and SareeCapture, PurchaseCamera and PurchaseLabels (46 KB together) before
  any photo is taken.
- **Production loads every tab on open:** Orders (33 KB), Transfers (30), Amendments (27), Editors (22) and
  DemandPlanning (22), next to ProductionWorkspace (62 KB).

## Plan, ranked by bytes saved per unit of risk

1. **Load the Supabase browser client only when it is needed** (every route, about 60 KB gz, about 0.3 s on slow 4G).
   In `lib/auth.tsx`, replace the static import with `await import("@/lib/supabase/client")` inside the sign-in,
   sign-up and sign-out handlers and the listener effect. Do the same in `lib/smart-capture/client.ts` and the two
   upload helpers. Risk: the auth-state listener starts a moment later. Check that sign-out in another tab and token
   refresh still reach the page (`auth-onboarding` suite and a browser sign-out check).
2. **Split Sales by moment of use** (about 45 KB gz JS plus the 59 KB raw `more.css`). Use `next/dynamic` for the
   checkout family, the issued-invoice and payment records, the invoice review, the share sheet, the scanner dialog
   and CustomerEditor. Preload each one on intent, such as cart open or scan button press, so the first tap doesn't wait.
   Risk: a visible loading frame on that first tap over slow 4G. Measure tab feedback, which must stay under 100 ms,
   with `v4-shop-timings.cjs`.
3. **Production: one tab's code at a time** (about 130 KB raw, about 38 KB gz). Load Orders, Transfers, Amendments,
   Editors and DemandPlanning when their tab opens.
4. **Purchase entry: defer capture and labels** (about 46 KB raw now). Find out why `os-store.tsx` is in this route
   at all. If only a few selectors are needed, a narrow module would save up to 196 KB raw (about 55 KB gz).
   This overlaps #127 and #131, which both edit `os-store.tsx`, so do it after they land.
5. **Stylesheets.** Scope `sales-v2.css` per screen, or move its rules for later screens into those screens' modules.
   After step 2, check whether Next's CSS chunking (`experimental.cssChunking`) reduces the 19 requests.
6. **Warm the other modules once the first screen is idle.** After the opened screen and its data are done, the
   service worker or `<link rel="prefetch">` fetches the hashed chunks of the other three modules, so the second
   module's first open becomes a cached open (0.65–1.03 s). `public/sw.js` deliberately keeps scripts out of Cache
   Storage today. Prefetching into the browser's HTTP cache needs no change to that policy.

Expected result: steps 1–3 cut the first Sales open by about 105 KB gz (332+49 → about 275 KB), or about 0.5 s on the
wire, and Production by about 100 KB gz. That takes roughly 0.5 s off each first open on slow 4G, which is still not under 1 s.
Under 1 s on a first-ever slow-4G open is not reachable by trimming alone. Step 6 makes every module after the first
open in about 1 s.

## Reproducing

```sh
NODE_OPTIONS=--max-old-space-size=6144 npx next build
# per-route gzip totals: read .next/app-build-manifest.json and gzip each listed file
# attribution: build once with productionBrowserSourceMaps: true (do not commit), then sum mapped segment lengths per source
```
