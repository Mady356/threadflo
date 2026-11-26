# Independent Bridge CI classifier review

This review is separate from implementation of `scripts/ci/bridge-installer-inputs.mjs` and `.github/workflows/bridge-windows.yml`. It uses source inspection and pure Node selection cases. It does not execute Windows, Rust compilation, installer packaging, hosted database operations or deployments.

## Dependency coverage

Using main commit `8a84da0cf467e9940937805f78420a1aab0f3da0` and the reviewed optimization tree, the final executable classifier discovers 146 inputs with zero unresolved local imports. Comparison against the separately collected [dependency audit](BRIDGE_INSTALLER_DEPENDENCIES.md) found no missing audited shared source, literal migration or canonical fixture input.

Independently executed selection cases:

| Changed file | Windows required | Application types required |
|---|---|---|
| `components/threadflo/purchase-entry/PurchaseEntry.tsx` | No | Yes |
| `components/threadflo/sales/SalesWorkspace.tsx` | No | Yes |
| `components/threadflo/purchase-entry/PurchaseTallyExport.tsx` | Yes | Yes |
| `lib/tax/gst.ts` | Yes | Yes |
| `supabase/migrations/015_fix_stock_delta_move.sql` | Yes | No |
| `scripts/sales-workspace-tests.ts` | Yes | Yes |
| `rust-toolchain.toml` | Yes | No |
| `Cargo.lock` | Yes | No |

The classifier reads both revisions, so removing or moving a dependency does not erase its old input relationship. Git comparison disables rename collapsing. Unavailable comparison data selects Windows rather than accepting a skip. Literal Sales fixture reads remain leaves; the Windows fixture consumes their text, not the complete unrelated Sales test import graph.

## Workflow contracts

- PR execution always creates the stable `installer` check. The final aggregate requires successful selection and successful selected validation; it cannot turn a failed selector, failed Windows build or failed selected type check into success.
- The full application type check moves to Ubuntu when application source changes without Windows inputs. The same check remains in the unchanged authoritative Windows script for genuine installer builds.
- All existing Windows build steps, regression invocations, architecture verification, toolchain selection, checksum generation and upload failure behavior remain intact.
- Manual dispatch retains the complete Windows job. Existing main has no tag or release event trigger to remove. Any future tag/release event reaching the selector selects Windows.
- Concurrency contains workflow name and PR number. A new commit can supersede only that PR's run of that workflow. Non-PR executions include unique run IDs and cannot cancel another main/manual/release execution.
- Development installer retention is seven days. Important Zoho test evidence remains fourteen days. The hypothetical tag/release retention branch preserves the original fourteen-day allowance; no release publishing or signing workflow is introduced. Historical artifacts, caches and runs are untouched.

## Conservative parsing findings

The initial review identified three future dependency cases, all corrected before sign-off:

1. npm flags before `run` were not recognized. Unrecognized nested npm syntax now retains every script value; the independent counterexample and unit case verify that a delegated script edit remains material.
2. A newly added root `rust-toolchain`/`rust-toolchain.toml` could affect Cargo through rustup override resolution. These paths, root Cargo manifests and locks now explicitly select Windows.
3. Literal files invoked by retained npm scripts and nested TypeScript `extends` configurations now become transitive graph roots. Computed or missing invoked script paths select Windows conservatively. Unit cases verify helper imports, nested configurations and computed paths.

Independent validation passes: `node --test scripts/ci/bridge-installer-inputs.test.mjs` reports fourteen groups passed, zero failed. A second independent case runner confirms all audited shared inputs and eleven SQL inputs are retained; unrelated Purchase/Sales edits select application types without Windows; a security-only npm command addition does not change the material manifest; and the optimization-only file set selects no Windows build.

The original and optimized Windows workload canonicalizations are equal: no build command, runner, toolchain, timeout, regression, architecture or checksum step changed. The [review JSON](evidence/independent-classifier-review.json) pins reviewed source/workflow hashes, individual cases and the [raw unit log](evidence/independent-classifier-tests.log). Final review result: **PASS** for the reviewed classifier and workflow bytes. Hosted branch protection and actual PR checks remain separate evidence, and this review does not claim a Windows execution.
