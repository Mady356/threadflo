# Satvaseekr Full Product Audit

**Date:** 2026-09-22  
**Scope:** Repository inspection, data-integrity fixes, Owner/Worker coherence, synthetic demo oracle, automated tests  
**Environment:** Next.js 15 App Router; operational UI backed by in-browser `localStorage` (`lib/os-store.tsx`); Supabase for auth / OCR / Zoho when configured  

---

## Executive summary

Satvaseekr already has a coherent **product shape**: Worker operational forms and Owner analytics share one in-memory OS store, with a documented pipeline (`submitOperationalForm` → store handlers → operational events). The lifecycle Purchase → Passport → Stock → Job → Sale → Owner → Accounting **exists in code**, but several stock mutations were incorrect, Owner access was wide open, and deep links from Owner panels to supplier/worker profiles were dead ends.

**Critical architectural finding:** the live Worker/Owner product does **not** persist operational ledger data to Supabase. Migrations and `services/*` describe a backend backbone that the UI does not use for day-to-day transactions. Treating Postgres as the runtime source of truth today would be incorrect.

This audit fixed the highest-severity inventory bugs, restored Owner authorization (with an explicit demo escape hatch), repaired Owner→transfer handoffs and party profile resolution, validated the synthetic demo oracle, and added inventory integrity tests.

---

## Feature inventory

| Area | Status | Evidence |
|------|--------|----------|
| Worker My Work / operational forms | **IMPLEMENTED** | `components/my-work/MyWorkWorkspace.tsx`, `lib/operational-form-registry.ts`, `lib/os-store.tsx` handlers |
| Purchase Entry / mapped invoice | **IMPLEMENTED** | `createPurchaseEntryFromInvoice`, `createMappedPurchaseInvoice` |
| Invoice OCR APIs | **PARTIAL** | `app/api/ocr/*`, `lib/server/ocr-service.ts` — real when `OPENAI_API_KEY` set; UI review path exists |
| Godown Transfer | **IMPLEMENTED** (fixed) | `createGodownTransferEntry` — no longer marks stock as non-owned |
| Job Issue | **IMPLEMENTED** | `createJobIssueEntry` |
| Job Receive | **IMPLEMENTED** (fixed) | `createJobReceiveEntry` — consumes issued units; receive as `in_stock` |
| Sales / POS | **IMPLEMENTED** (fixed) | `createSaleEntry` — qty-aware stock; insufficient-stock guard |
| Purchase / Sales returns | **PARTIAL** | Linked to originals; qty/unit semantics inconsistent across paths |
| Master (Item / Supplier / Customer) | **IMPLEMENTED** | `/master`, profiles, products |
| Mobile Worker OS | **PARTIAL** | `useWorkerFormMode`, bottom nav in `AppShell`; draft/safe-area polish incomplete |
| Owner Workspace | **IMPLEMENTED** | `app/owner/**`, shared `lib/owner/analytics.ts` |
| Owner Reports | **PARTIAL** | Catalogue + render; filters/export stubbed |
| Ask Satvaseekr | **PARTIAL / scaffold** | Rule-based `answerOwnerQuestion`; localStorage chats; no LLM API; no server auth |
| Accounting (Zoho) | **PARTIAL** | Real outbox/OAuth when env set; ops succeed if sync fails; blocked for synthetic demo |
| Auth / roles | **PARTIAL** | Supabase or dev fallback; Owner gate restored in this pass |
| Onboarding / migration import | **NOT IMPLEMENTED** (thin UI) | `/onboarding`, settings tabs mostly copy |
| Synthetic demo seed | **IMPLEMENTED** | `lib/demo/*`, Settings → Phase controls, `npm run test:demo-oracle` |
| Dual `lib/store.tsx` legacy | **NOT APPLICABLE** to UI | Unused by app routes |

Status key: **IMPLEMENTED** · **PARTIAL** · **UI ONLY** · **BROKEN** · **NOT IMPLEMENTED** · **NOT APPLICABLE**

---

## Architecture findings

1. **Single UI source of truth:** `OSStoreProvider` + `temporaryLocalDataStore` (`satvaseekr_os_local_data_v1`).
2. **Parallel unused backend:** `services/purchaseService.ts`, `inventoryService.ts`, `salesService.ts` + Supabase migrations `001`–`011` are not wired into Worker/Owner mutations.
3. **RLS incomplete for ERP tables:** auth/vision/accounting have policies; core `004` backbone and AI conversation tables lack tenant RLS suitable for multi-business production.
4. **AI tables exist (`011_ai_conversations.sql`) but Ask uses localStorage** (`lib/owner/chat-store.ts`).
5. **Landing inconsistency:** person layout sends owners to `/owner`; some role helpers still prefer `/purchase`.

---

## Data-integrity findings

### Fixed in this pass (P0)

| Issue | Before | After |
|-------|--------|-------|
| Godown transfer wiped Owner inventory | Units status → `transferred` (excluded from owned stock) | Location moves; status stays stock-bearing; partial qty split supported |
| Sale marked all units sold | Any sale on a product flipped every unit to `sold` | Decrements qty; marks sold only when unit qty hits 0; throws if insufficient stock |
| Job receive double-counted | Appended new `in_production` units without consuming issued | Consumes `in_production` qty; received units are `in_stock` |

### Remaining (documented)

| Severity | Issue | Path |
|----------|-------|------|
| P0/P1 | Repurchase always appends new inventory units (possible inflation) | `createPurchaseEntryFromInvoice` ~1642+ |
| P1 | `receiveJob` legacy path skips inventory | `lib/os-store.tsx`, used from persona screens |
| P1 | Three type layers (`os-types`, `backend-types`, SQL) diverge | round-trip risk |
| P1 | Accounting enqueue for returns checks `primary.id` but handlers return `returnId` | sync may never fire for returns |
| P2 | Opening stock / stock_adjustment registry mapping weak | `operational-form-registry` |

Supplier vs karigar: Owner analytics use `isPurchaseSupplier` (`party_type === "supplier"`). Seed and synthetic demo keep purchase suppliers distinct from workers. Residual risk if a product’s `supplier_id` is set to a karigar without purchase history.

---

## Worker Laptop findings

- Structure Purchase / Production / Sales is present via OS form nav and My Work.
- Forms submit through registry + real store handlers (not mock buttons) for core flows.
- Draft tab preservation and full SuccessERP parity still incomplete (`docs/form-parity-matrix.md` notes missing reference screenshots).
- Tax/accounting fields exist on purchase; worker does not manage Zoho (correct).

---

## Worker Phone findings

- Phone mode via `useWorkerFormMode`; Master can still be reachable depending on experience routing — needs continued mobile nav audit.
- Transfer / Job Issue / Sale scan-first patterns exist in My Work forms; not every leaf route is phone-optimized.
- Safe-area / keyboard overlap: not systematically verified in browser this pass (limitation).

---

## OCR / image findings

- Server OCR routes implemented; provider gated by env.
- Invoice confirm APIs exist; raw OCR must not post to accounting (enqueue only after operational finalize — and demo blocked).
- Vision review migrations (`009`) + APIs present; product attributes should remain human-confirmed (UI review paths exist).

---

## Master / Passport findings

- Product Passport route `/products/[id]` is live.
- Customer Passport `/sales/customers/[id]` live.
- Supplier/worker `/profiles/[id]` **fixed** to resolve ExternalParty ids (synthesize read-only person context when no PersonProfile row).
- Job panel still links to `/production` (soft dead end; remaining P1).

---

## Owner Workspace findings

- Overview / Inventory / Sales / Production / Customers / Suppliers share `useOwnerAnalytics` → `lib/owner/analytics.ts` (no hardcoded metric cards for production claims).
- Synthetic demo + oracle: metrics match `demo_manifest.json` (`npm run test:demo-oracle`).
- Thin demo overlay opt-in only; skipped for synthetic tenant.
- UI: mild slogan density reduced on Ask empty state this pass; metric rows already non-card.

---

## Ask Satvaseekr findings

| Capability | Status |
|------------|--------|
| Full Ask UI + projects/chats | **PARTIAL** — client localStorage |
| Deterministic grounded answers | **IMPLEMENTED** — regex over calculated facts |
| LLM / model provider layer | **NOT IMPLEMENTED** |
| Server-side context validation | **NOT IMPLEMENTED** |
| Consequential AI actions | Prefill links only; transfer handoff **fixed** to honor `productIds` |
| Decision memory | Demo localStorage (`lib/owner/decisions.ts`) |

---

## Accounting findings

- Zoho OAuth, org select, enqueue, retry foundations in `lib/integrations/accounting/*` + `app/api/integrations/**`.
- Operational success independent of sync (try/catch around enqueue).
- Synthetic demo: enqueue blocked (`client-enqueue.ts` + store `is_demo` guard); integrations page banner.
- Never claim sync success without provider — UI reflects configured status.

---

## Security / permissions findings

| Issue | Status |
|-------|--------|
| `canAccessOwnerWorkspace` always true | **FIXED** — Owner/Admin experience only; `NEXT_PUBLIC_OWNER_OPEN=1` for demos |
| Client-only RoleRouteGuard | Remaining — no server gate for `/owner` pages |
| Cross-business isolation in UI store | Single local tenant in browser; multi-tenant Postgres path incomplete |
| Ask / chat privacy | localStorage; no RLS on unused AI tables |

---

## Onboarding findings

- Business/user/location setup: Settings tabs show seed data; not a guided importer.
- Opening stock / barcode map / taxonomy import: **NOT IMPLEMENTED** as productized flow.
- **Recommendation:** phased onboarding milestone (see below), not a drive-by mega-feature.

---

## Performance / accessibility findings

- Many lists load full in-memory arrays (acceptable for current local store; not for server-scale).
- Lint: 0 errors, existing `<img>` / hook dependency warnings.
- Icon buttons: Owner panel close has `aria-label`; broader audit incomplete.

---

## UI/UX improvements made

1. Ask empty state: removed soft slogan; clearer “New chat” / factual subtitle.
2. Transfer screen: uses Owner `productIds` / `toLocationId`; clearer stock counts by owned qty.
3. Integrations: synthetic demo blocked banner (prior work retained).
4. Settings Phase tab: Load / Reset synthetic demo (prior work).

---

## Detailed issue register

| ID | Severity | Issue | Evidence | Repro | Fix / proposal | Status |
|----|----------|-------|----------|-------|----------------|--------|
| A1 | P0 | Transfer set unit status `transferred` → Owner inventory value dropped | `createGodownTransferEntry` | Transfer any item; check Owner inventory | Keep stock-bearing status; move location; split partial qty | **Fixed** |
| A2 | P0 | Sale marked every unit sold | `createSaleEntry` | Sell qty 1 of multi-qty product | Qty decrement + insufficient stock throw | **Fixed** |
| A3 | P0 | Job receive double-counted stock | `createJobReceiveEntry` | Issue then receive | Consume `in_production`; receive as `in_stock` | **Fixed** |
| A4 | P0 | Owner open to all roles | `lib/person-layout.ts` | Open `/owner` as worker | Restrict to owner experience; env override | **Fixed** |
| A5 | P1 | Owner Ask transfer ignored `productIds` | `TransferScreen` | Ask → Create transfer | Read query params | **Fixed** |
| A6 | P1 | Supplier/worker profile 404 | `findPerson` / panels → `/profiles/{party.id}` | Open supplier passport | Resolve party id / synthesize profile | **Fixed** |
| A7 | P1 | Operational data not in Supabase | `temporaryLocalDataStore` vs migrations | N/A | Backend cutover milestone | **Open** |
| A8 | P1 | Ask no server auth / context validation | `lib/owner/chat-store.ts`, `ask.ts` | N/A | API + RLS + authorize entity IDs | **Open** |
| A9 | P1 | Purchase repurchase unit inflation | purchase handlers | Re-buy same passport | Merge/increment units | **Open** |
| A10 | P1 | Return accounting enqueue miss | `submitOperationalForm` | Finalize return | Map `returnId` → enqueue | **Open** |
| A11 | P2 | Report filters/export stub | `OwnerReportView` | Open report | Wire filters/export | **Open** |
| A12 | P2 | Job deep link soft | Owner job panel | View full job | `/production?jobId=` | **Open** |
| A13 | P3 | Ask slogan density | `OwnerAsk.tsx` | Empty Ask | Copy trimmed | **Fixed** |

---

## Implementation changes (this audit)

- `lib/os-store.tsx` — transfer / sale / job-receive integrity
- `lib/person-layout.ts` — Owner access gate
- `lib/person-passport.ts` — party id resolution + synthesized profiles
- `components/persona/RoleScreens.tsx` — transfer handoff
- `components/owner/OwnerAsk.tsx` — copy polish
- `.env.example` — `NEXT_PUBLIC_OWNER_OPEN`
- `scripts/inventory-integrity-tests.ts` + `npm run test:inventory`
- Prior synthetic demo stack retained (`lib/demo/*`, oracle)

**Database migrations:** none applied. No destructive DB changes. No real merchant data modified.

---

## Tests executed

| Test | Result |
|------|--------|
| `npx tsc --noEmit` | Pass |
| `npm run lint` | Pass (0 errors, 26 pre-existing warnings) |
| `npm run build` | Pass |
| `npm run test:owner` | Pass |
| `npm run test:demo-oracle` | Pass (all Owner metrics match oracle) |
| `npm run test:inventory` | Pass |
| `npm run test:accounting` | Not re-run this pass |
| Browser E2E lifecycle | **Not executed** — do not claim UI click path passed |

---

## Known limitations

- No offline mode.
- Payment mode on sale ≠ settled payment provider.
- Ask answers are rule-based, not an LLM.
- Multi-tenant production isolation depends on future Supabase cutover + RLS.
- Synthetic demo uses controlled fixture import (not domain replay) by design to avoid double movements.

---

## Remaining priorities

### P0 / P1 still open
- Wire operational ledger to Supabase (or explicitly document local-only pilot mode).
- Purchase unit merge / repurchase inflation.
- Ask server authorization + conversation persistence with RLS.
- Return accounting enqueue mapping.
- Browser E2E for full lifecycle on synthetic tenant.

### P2
- Report filters/export; job deep links; mobile safe-area / draft audit; onboarding importer plan.

### P3
- Wider a11y; unused legacy `lib/store.tsx` cleanup.

---

## Recommended next engineering milestones

1. **Ledger cutover design** — map `os-types` ↔ Supabase `004` with idempotent writers; stop dual truth.
2. **Inventory reconciliation suite** — expand `test:inventory` to call extracted pure functions shared with `os-store` (or thin domain module).
3. **Ask v1 backend** — persist chats to `011` tables with RLS; keep deterministic tools for metrics; optional model adapter behind interface.
4. **Onboarding MVP** — locations, users, item/supplier CSV, opening stock, barcode map; no mega wizard.
5. **Mobile Worker pass** — one-hand forms, drafts, Master absent from phone nav, keyboard-safe CTAs.

---

## Success criteria checklist

| Criterion | Met? |
|-----------|------|
| Explain how major features work | Yes |
| Distinguish real vs mock/UI-only | Yes |
| Critical inconsistencies identified | Yes |
| Important safe fixes implemented | Yes (A1–A6) |
| Inventory history vs state in tests | Partial (unit math tests; full store E2E pending) |
| Passport connections | Improved (party links fixed) |
| Supplier vs karigar | Correct in Owner analytics |
| Laptop/Phone usable | Laptop core yes; phone not fully browser-verified |
| Owner metrics consistent | Yes (+ demo oracle) |
| Reports link to records | Partial |
| Contextual Ask authorized | No (client-only) — documented |
| AI cannot silently execute ops | Yes (links + confirm) |
| Accounting failure ≠ ops corruption | Yes |
| Cross-business leakage tested | N/A for single local store |
| Production data undamaged | Yes |
| Build / typecheck / lint / tests | Pass |

---

*End of audit report.*
