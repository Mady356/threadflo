# Satvaseekr Phased Deployment

Satvaseekr is built as a full OS, but **exposed progressively** by pilot phase. Phasing controls visibility only — no modules are deleted.

## Environment variable

```bash
NEXT_PUBLIC_SATVASEEKR_PHASE=internal   # default — team testing
NEXT_PUBLIC_SATVASEEKR_PHASE=phase1       # Inward + Inventory pilot
NEXT_PUBLIC_SATVASEEKR_PHASE=phase2       # Production / Jobwork
NEXT_PUBLIC_SATVASEEKR_PHASE=phase3       # Retail / Sales
NEXT_PUBLIC_SATVASEEKR_PHASE=phase4       # Communication boards
NEXT_PUBLIC_SATVASEEKR_PHASE=phase5       # Intelligence / AI layer
```

Allowed values: `internal`, `phase1`, `phase2`, `phase3`, `phase4`, `phase5`.

Default if unset: `internal`.

## Run each phase locally

```bash
# Internal — all modules, debug tools, phase preview
NEXT_PUBLIC_SATVASEEKR_PHASE=internal npm run dev

# Phase 1 pilot preview
NEXT_PUBLIC_SATVASEEKR_PHASE=phase1 npm run dev

# Phase 2–5 similarly
NEXT_PUBLIC_SATVASEEKR_PHASE=phase2 npm run dev
```

Or create `.env.local`:

```
NEXT_PUBLIC_SATVASEEKR_PHASE=phase1
```

### Admin phase preview (internal only)

When `NEXT_PUBLIC_SATVASEEKR_PHASE=internal`, use the **Admin phase preview** dropdown in the sidebar to simulate Phase 1–5 views without changing the env variable. Preview state is stored in `localStorage` (`satvaseekr_phase_preview`).

## Deploy Phase 1 safely

1. Set production env: `NEXT_PUBLIC_SATVASEEKR_PHASE=phase1`
2. Build and deploy: `npm run build && npm start` (or your host’s deploy flow)
3. Confirm banner: *"Phase 1 Pilot: Inward + Inventory only..."*
4. Walk through readiness checklist at `/settings/phase-readiness`
5. Run seed scope review: `npm run seed:phase1`
6. Demo only Phase 1 success flow (see below)
7. Do **not** link to hidden routes in training materials

### Phase 1 success flow (demo script)

1. Invoice/photo or manual supplier purchase entry → `/inward`
2. Purchase entry confirmed
3. Product created or linked as reorder → `/products`
4. Product photo attached
5. Inventory created → `/inventory`
6. Godown movement tracked
7. Basic accounting/GST export → `/accounting`
8. Event/activity log updated (visible in internal mode)

## What each phase exposes

| Phase | Visible modules | Hidden / disabled |
|-------|-----------------|-------------------|
| **internal** | All modules, debug, raw events, seed tools, feature flags | — |
| **phase1** | Home, Inward, Products, Inventory, Legacy, GST (basic), Settings (limited), Orders (reorder placeholder) | Production, Retail, Boards, Insights, AI |
| **phase2** | Phase 1 + Production/Jobwork, WIP, QC, khaka | Retail, Boards, AI |
| **phase3** | Phase 2 + Sales/Catalogue, customer interactions, dead stock gallery | Boards, full AI |
| **phase4** | Phase 3 + Message boards, party boards | AI intelligence |
| **phase5** | Full OS + Insights, legacy discover/vocabulary/exports | Experimental only |

Config source: `src/config/phases.ts`

## What NOT to demo yet

| Phase | Do not demo |
|-------|-------------|
| phase1 | Production kanban, retail catalog, message boards, AI insights, full procurement |
| phase2 | Retail sales flow, WhatsApp-like boards, AI suggestions |
| phase3 | Internal boards, supplier intelligence |
| phase4 | AI similarity, OCR automation at scale |
| phase5 | Experimental/mock services without fallback |

## Pilot readiness checklist

Open `/settings/phase-readiness` in the app for the live checklist for the current phase.

Phase 1 required items:

- Stock valuation method confirmed
- Barcode/item code convention confirmed
- Entity structure confirmed (Advayam + Palki)
- CA reviewed basic GST export format
- At least 20 real invoices tested (if OCR enabled)
- One full test flow with real data
- Legacy ERP cutover/parallel-use policy documented

## Seed scripts

```bash
npm run seed:phase1
npm run seed:phase2
npm run seed:phase3
npm run seed:phase4
npm run seed:phase5
```

These print entity counts and scope for each phase’s demo data (from `lib/os-data.ts`). Use them to verify demo prep before a pilot.

## Rollback

To roll back a deployed pilot:

1. Change `NEXT_PUBLIC_SATVASEEKR_PHASE` to `internal` or the previous phase (e.g. `phase1` → `internal`)
2. Redeploy (no code rollback required)
3. Hidden modules remain in the codebase but are gated again
4. Event log entries retain `active_phase` tag for analytics

## Feature flag helpers

```typescript
import { isModuleEnabled, isFeatureEnabled, getCurrentPhaseConfig } from "@/lib/phases";

isModuleEnabled("production");        // false in phase1
isFeatureEnabled("basic_gst_export"); // true in phase1
getCurrentPhaseConfig();              // full phase config object
```

## Direct URL access to disabled modules

If a user visits a disabled route (e.g. `/production` in phase1), they see a read-only **“built but not enabled”** screen — not a 404. No accidental use of unfinished workflows.

## Event tagging

All `RawDataEvent` and `ActivityLog` entries include `active_phase` so analytics can filter by pilot phase.

## Remaining risks / ungated areas

- **Legacy routes** (`/discover`, `/vocabulary`, `/exports`): visible only in `internal` and `phase5`; still on legacy store
- **Sub-routes** (`/products/new`, `/products/[id]`): gated via parent `products` module
- **No server-side auth**: phase gating is client-side; env var is public (`NEXT_PUBLIC_*`)
- **In-memory state**: phase does not filter seed data at runtime yet — full `os-data.ts` loads on mount; use phase-specific demos via env + nav gating
- **Legacy store actions**: not phase-gated separately from OS store
- **OCR/AI**: placeholder services; flagged as disabled features until phase5

## Core philosophy (unchanged)

- OS-first, photo-supported
- AI is optional
- Workflow data is source of truth
- Phasing = exposure control, not vision reduction
