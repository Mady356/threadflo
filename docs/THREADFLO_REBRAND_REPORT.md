# threadflo rebrand report

**Branch:** `rebrand/threadflo`  
**Worktree:** `/Users/maadhavangupta/Downloads/CS/Satvaseekr-OS-threadflo-rebrand`  
**Base commit:** `83e931b` (`main`) — isolated from the active browser-testing worktree  
**Date:** 2026-09-23  
**Production / staging DB:** not modified  
**External accounts (GitHub / Vercel / Supabase / Zoho):** not modified  

## Verdict

| Area | Status |
|---|---|
| User-visible product name → **threadflo** | **DONE** in this branch |
| Assistant → **Ask threadflo** | **DONE** |
| Metadata / PWA / offline | **DONE** |
| Technical env / storage / migrations preserved | **DONE** |
| Vercel deployment verified | **NO** — not deployed; do not claim live |
| Merged onto browser-validation branch | **DONE** via `integrate/threadflo` (see `docs/THREADFLO_INTEGRATION_REPORT.md`, tip `8790db8`) |

---

## Phase 1 — Brand inventory (classification)

Approximately **280** `satvaseekr` / `Satvaseekr` / `SATVASEEKR` hits across the repo at inventory time.

### 1. User-visible branding → **renamed**
Login/signup chrome, sidebar wordmark, AppShell loading, Owner Ask, Contextual Assistant, PWA install prompt, Mobile Worker chrome, phase guard copy, profiles/settings integration copy, print Role ID label, README narrative, offline page, manifest / document titles.

### 2. Internal code identifiers → **preserved**
`useSatvaseekrExperience`, `SatvaseekrExperience`, `SatvaseekrWorkspace`, `useSatvaseekrWorkspace`, package name `satvaseekr-os`, hook/file names. Renaming these would churn every import without user benefit.

### 3. Database / migrations → **preserved**
All `supabase/migrations/*` left unchanged. No table/column renames. Applied history and RLS policies stay valid.

### 4. Environment variables → **preserved** (+ optional aliases)
Kept: `SATVASEEKR_APP_ENV`, `NEXT_PUBLIC_SATVASEEKR_APP_ENV`, `NEXT_PUBLIC_SATVASEEKR_PHASE`, `SATVASEEKR_EXPECTED_DB_HINT`, and all related deploy keys.  
Optional alias: `NEXT_PUBLIC_THREADFLO_PHASE` falls back only when the SATVASEEKR phase env is unset (`lib/phase-utils.ts`). Primary always wins.

### 5. Persistent browser storage → **preserved**
Examples kept: `satvaseekr_os_local_data_v1`, `satvaseekr-sidebar-collapsed`, `satvaseekr-worker-*`, `satvaseekr:last_opened_*`, `satvaseekr-owner-ask-history`, `satvaseekr-ai-*`, `satvaseekr-workspace`, `satvaseekr_dev_auth`, `satvaseekr-worker-form-mode`.  
`lib/branding.ts` exports `readStorageWithLegacy()` for future primary+legacy reads; no keys deleted.

### 6. Auth / integration URLs → **preserved**
Supabase URL/keys, Zoho OAuth/webhooks, middleware cookie `satvaseekr_dev_auth`, evidence bucket name `satvaseekr-evidence`.

### 7. Documentation / historical audits → **mostly preserved**
`docs/audits/SATVASEEKR_*.md` and historical audit filenames kept as historical records. This report is the new canonical rebrand doc.

### 8. Demo fixtures / seeds → **preserved**
`satvaseekr_demo_seed/`, `@satvaseekr.local` seed emails, demo overlay flags, checksums, accounting isolation. Merchant/business seed **names** (e.g. Ambala Fashion) untouched.

---

## Phase 2–4 — What changed

### Central config
New file: [`lib/branding.ts`](../lib/branding.ts)

| Constant | Value |
|---|---|
| `BRAND.name` | `threadflo` (lowercase always) |
| `BRAND.assistantName` | `Ask threadflo` |
| `BRAND.documentTitle` / `appName` | `threadflo` |
| `BRAND.legacyCodeName` | `satvaseekr` |

Helpers: `brandName()`, `assistantBrandName()`, `assistantRoleLabel()` (maps persisted role `satvaseekr` → display **Ask threadflo**), `openingBrandMessage()`, `newToBrandQuestion()`, `readStorageWithLegacy()`.

### Application surfaces updated
- `app/layout.tsx` — title, description, Open Graph, Twitter, appleWebApp
- `public/manifest.json`, `public/offline.html`
- `components/auth/AuthForm.tsx`, `AppShell.tsx`, `AppSidebar.tsx`
- `components/owner/OwnerAsk.tsx`, `ContextualAssistant.tsx`, `OwnerMore.tsx`, `OwnerItemDetail.tsx`
- `components/pwa/InstallAppPrompt.tsx`, `mobile/MobileWorkerOS.tsx`
- `components/PhaseRouteGuard.tsx`, `master/ProfilesWorkspace.tsx`
- `app/settings/page.tsx`, `app/settings/integrations/page.tsx`
- `app/print/person-id/[id]/page.tsx`, `app/page.tsx`
- `lib/person-layout.ts` (nav label), `lib/owner/ask.ts` / `explain.ts` (copy; roles preserved)
- `lib/server/ocr-service.ts` (system prompts)
- CSS alias `--threadflo-sidebar-width` → `var(--satvaseekr-sidebar-width)`
- `README.md` narrative (paths under `satvaseekr_*` / image filenames kept)

### Ask threadflo
Visible labels and empty/welcome copy use **Ask threadflo**.  
Persisted message `role: "satvaseekr"` and AI chat storage keys unchanged so historical conversations remain loadable.

Design system (cream / muted green / minimalist) unchanged — text wordmark only.

---

## Phase 5 — Compatibility matrix

| Concern | Action |
|---|---|
| DB schema / migrations | Unchanged |
| Env vars | Unchanged; optional THREADFLO phase alias |
| localStorage / cookies | Unchanged |
| Demo seed folder / checksums | Unchanged |
| npm package name `satvaseekr-os` | Unchanged |
| Supabase project refs | Unchanged |
| Zoho / accounting callbacks | Unchanged |
| Merchant business records | Unchanged |

---

## Phase 6 — External changes checklist (manual; not done)

Do **not** automate these. Existing URLs must keep working during transition.

- [ ] GitHub repository rename / redirect
- [ ] Vercel project display names (Staging / Demo / Production) — env vars stay `SATVASEEKR_*` until dual-written
- [ ] Supabase project **display** name only (not ref)
- [ ] Custom domain(s) + DNS
- [ ] Supabase Auth Site URL + redirect allowlist
- [ ] OAuth callback URLs (Google / Zoho / others)
- [ ] Webhook endpoints allowlists
- [ ] Accounting integration redirect URIs
- [ ] Transactional email sender name/address (“threadflo” display; keep verified domains)

---

## Phase 7 — Tests executed (this worktree)

| Command | Result |
|---|---|
| `npm run test:branding` | **PASS** |
| `npx tsc --noEmit` | **PASS** |
| `npm run lint` | **PASS** (0 errors; pre-existing warnings) |
| `npm run test:inventory` | **PASS** |
| `npm run test:owner` | **PASS** |
| `npm run test:demo-oracle` | **PASS** |
| `npm run test:accounting` | **FAIL** — pre-existing uuid `"biz-1"` error; unrelated to branding |
| `npm run build` | **PASS** |
| `test:ops-security` | **SKIP** — script not on base commit `83e931b` |
| Authenticated browser lifecycle / cross-device | **NOT RUN HERE** — owned by the other worktree; must re-run after merge |

Post-change UI scan: no obsolete **Satvaseekr** branding in `components/`, `app/`, `public/` except intentional identifier names (`useSatvaseekr*`, CSS/storage keys).

---

## Merge instructions

1. Finish authenticated browser validation on the **main** worktree (`Satvaseekr-OS`). Do not merge until that suite is green on a verified commit.
2. From the browser-testing branch/commit:
   ```bash
   git fetch
   git checkout <verified-browser-commit>
   git merge rebrand/threadflo
   # or: git rebase rebrand/threadflo onto verified commit from the rebrand worktree
   ```
3. Resolve conflicts carefully:
   - Prefer **threadflo** for user-visible strings
   - Prefer **satvaseekr*** for storage keys, env names, and migration files
   - Re-apply `lib/branding.ts` imports if cutover files (e.g. newer `AppShell`) conflict
4. Re-run **complete** staging browser lifecycle + cross-device Playwright tests. Do not weaken assertions.
5. Re-run: `tsc`, `lint`, `build`, `test:inventory`, `test:owner`, `test:demo-oracle`, `test:branding`, `test:staging-remote`, `test:e2e` (browser validation).

Worktree helper:
```bash
git worktree list
# remove when finished:
# git worktree remove /Users/maadhavangupta/Downloads/CS/Satvaseekr-OS-threadflo-rebrand
```

---

## Vercel deployment checklist (after merge)

1. Deploy to **Staging** only first (not Production).
2. Confirm env still uses staging Supabase + `SATVASEEKR_*` / `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`.
3. Manually verify UI: login wordmark, sidebar, Ask threadflo, tab title, PWA name, offline page.
4. Confirm Auth redirects still work (unchanged URLs).
5. Only then consider Production — and only after independent visual + auth verification.  
   **Do not claim the rebrand is complete on Vercel until that verification happens.**

---

## Intentionally preserved identifiers (non-exhaustive)

`SATVASEEKR_APP_ENV`, `NEXT_PUBLIC_SATVASEEKR_*`, `satvaseekr_dev_auth`, `satvaseekr-os` package name, `satvaseekr_demo_seed/`, `satvaseekr-evidence`, `role: "satvaseekr"`, `useSatvaseekrExperience`, `SatvaseekrWorkspace`, `--satvaseekr-sidebar-width`, worker/owner localStorage prefixes, migration filenames/`docs/audits/SATVASEEKR_*`.
