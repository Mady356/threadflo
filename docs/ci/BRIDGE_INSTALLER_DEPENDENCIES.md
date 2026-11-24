# Bridge Windows installer dependency audit

The Windows job builds the installed Electron application and its Rust sidecar. The root Next.js application is not embedded in that installer. This audit uses main commit `8a84da0cf467e9940937805f78420a1aab0f3da0`; it does not run a Windows build or change application behavior.

The [machine-readable graph](evidence/dependency-graph.json) records 218 conservative local import edges, 88 source files, 11 literal migration inputs and SHA-256 hashes for 165 inspected inputs. It includes type-only imports. Browser-fixture imports embedded in strings resolve from the repository root. The graph is review evidence; the CI classifier remains the executable decision.

## Authoritative execution chain

`bridge-desktop/build-windows.ps1` runs the following commands without publishing or signing:

| Stage | Command/input | Why it matters |
|---|---|---|
| Root install | `npm ci` | Root manifest, lockfile, npm configuration, lifecycle scripts and installed shared dependencies affect compilation and tests. |
| Type check | `npx tsc --noEmit` | Root `tsconfig.json`, `next-env.d.ts` and application TS/TSX are checked whenever the genuine installer build runs. |
| Bridge regression | `npm run test:bridge` | Compiles `scripts/bridge-tests.ts`, runs service/unit tests and the migration, bootstrap, shop SQL and orchestration suites. |
| Automatic sync regression | `node scripts/bridge-automation-tests.mjs` | Reads the canonical Sales fixture as text and executes real migration SQL in disposable PGlite; includes financial cases. |
| Native regression/build | `cargo test --locked`, `cargo build --locked` | Rust sources, embedded scripts/assets, Cargo manifest/lockfile, Tauri configuration, capabilities and build configuration. |
| Desktop install | `npm ci --prefix bridge-desktop` | Desktop manifest/lockfile and Electron/builder dependencies. |
| Desktop unit tests | `npm --prefix bridge-desktop run test` | Request-policy and cross-manifest version tests. |
| Browser fixtures | Chromium install; `npm --prefix bridge-desktop run test:ui` | Desktop renderer, identity review, Purchase export, financial status/payment and shop import fixtures. |
| Electron/native smoke | `npm --prefix bridge-desktop run test:electron` | Real Electron application and the development native engine. |
| Release engine/package | `cargo build --locked --release`; `npm --prefix bridge-desktop run pack:win -- --publish never` | Embeds the x64 native `.exe`; builds the NSIS development installer. |
| Architecture/checksum | `verify-windows-engine.cjs`; workflow SHA-256 step | Packaging rejects missing/non-PE/non-x64 engines and emits installer checksums. |

`build.mjs` bundles `bridge-desktop/renderer.tsx` → `components/bridge/desktop/DesktopWorkspace.tsx`, its Tally setup/review components and `ShopImport`. It also copies two fonts from `bridge-agent/ui/fonts` and the Rust crate's icon. `bridge-desktop/package.json` packages `main.cjs`, `preload.cjs`, `policy.cjs`, `updates.cjs` and `dist/**`; `extraResources` embeds `bridge-agent/src-tauri/target/release/threadflo-bridge.exe`. Keeping all `bridge-agent/**` and `bridge-desktop/**` changes material covers packaging, assets, architecture verification and future signing configuration conservatively.

## Shared source inputs

Changes to the Bridge API, Bridge server library, Bridge components and settings remain material even where an individual file is not in the renderer bundle: these form the desktop's server contract. Existing Bridge tests and their configuration remain material.

The desktop fixtures additionally consume these specific web components:

- `components/threadflo/purchase-entry/PurchaseTallyExport.tsx`
- `components/threadflo/purchase-entry/SupplierPayments.tsx`
- `components/threadflo/sales/TallyFinancialStatus.tsx`
- `components/threadflo/threadflo.css`, `purchase-entry/purchase-entry.css`, `purchase-entry/purchase-journey.css`

Their import closure reaches shared UI/foundation/icon modules, workspace/auth/bootstrap modules, accounting labels, client cache and configuration. Bridge service tests additionally reach accounting crypto, Supabase admin/configuration/environment helpers, tax calculation, Sales voucher/Purchase invoice models, form/work-item models and related types. The exact file list is in `shared_source_import_closure` in the JSON graph. These actual shared dependencies must remain material; a blanket “everything outside bridge directories is unrelated” filter would miss them.

By contrast, the following old trigger entries are not imported by the payload or Bridge fixtures: `PurchaseEntry.tsx`, `PurchaseListActions.tsx`, `SalesWorkspace.tsx`, `SalesReturns.tsx`, `lib/server/operational/mutations.ts` and `lib/server/sales-workspace.ts`. Their ordinary UI/server edits do not change the Windows installer or the Bridge test dependency graph. The root application type check still runs inside every genuine installer build; the standalone lightweight validation can cover application source without native packaging.

## Disposable SQL fixture inputs

The Windows script's existing tests read all of the following files. The old filters omitted `015`, `027` and `046`, so an optimization must also close those gaps:

| Migration | Consumer |
|---|---|
| `015_fix_stock_delta_move.sql` | Automatic sync fixture |
| `027_sales_workspace.sql` | Automatic sync fixture |
| `046_purchase_return_safeguards.sql` | Financial fixture cases |
| `053_threadflo_bridge.sql` | Migration/bootstrap/shop/automatic sync fixtures |
| `057_bridge_receipt_review.sql` | Automatic sync fixture |
| `058_bridge_identity_baseline.sql` | Bootstrap/shop/automatic sync fixtures |
| `064_bridge_automation_documents.sql` | Automatic sync fixture |
| `070_bridge_guided_setup.sql` | Bootstrap fixture |
| `071_bridge_purchase_automation.sql` | Automatic sync fixture |
| `074_bridge_settlements_returns.sql` | Financial fixture cases |
| `075_bridge_shop_import.sql` | Shop database/orchestration fixtures |

`scripts/sales-workspace-tests.ts` is also an explicit input: `bridge-automation-tests.mjs` extracts its canonical minimal SQL schema. It is not sufficient to filter only files named `bridge-*`. Source-faithful migration validation remains separate and must retain all of its checks; this inventory does not replace it.

## Root manifest discrimination

An unrelated npm test-script addition alone does not change installed dependencies or the installer execution chain. Compare parsed manifests conservatively, preserving all non-`scripts` fields and all scripts that the installer can invoke. In particular, changes to `test:bridge`, its `pretest:bridge`/`posttest:bridge` hooks, npm install lifecycle scripts or scripts called transitively from those commands must trigger Windows. Unknown fields or an unresolvable decision should trigger the build. A dependency, engine, package-manager, workspace, override or lockfile change stays material even when the changed package appears unrelated: `npm ci` installs the complete root lockfile and the existing type check spans the application.

The security PR's new `test:security:stock-db` command can therefore be recognized as unrelated without dropping any security test. It belongs to its security workflow; it does not need to produce another development installer.

## Release boundary

At the audited main head, Bridge defines only `workflow_dispatch`, path-filtered pushes to `main` and path-filtered PRs targeting `main`. There are no tag/release event triggers to remove. Manual dispatch must always build. The current workflow is explicitly an unsigned development build and does not publish.

`bridge-desktop/electron-builder.signed.cjs` is present but not invoked by `build-windows.ps1`. It requires a signed-release policy and publisher, forces signing and enables executable signature editing. The optimization preserves this file and the architecture/update-policy checks. It must not claim that development CI supplies signing or authorize publishing.

The [Bridge release requirements](../bridge/README.md), [signing handoff](../bridge/CODE_SIGNING.md) and [implementation status](../bridge/IMPLEMENTATION_STATUS.md) require explicit release approval, trusted signatures, update/rollback acceptance and physical/Windows acceptance. They define no shorter artifact retention allowance for actual released installers. Seven-day retention applies to the development artifact produced by this workflow; existing release evidence and historical artifacts are untouched.
