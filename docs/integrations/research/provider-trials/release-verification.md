# Local release verification — proposed limited exception

**Unified candidate status.** The procedure below is the historical proposal from PR #52. This branch exposes `npm run research:local -- build <commit>` and `npm run research:local -- verify <commit> <provider> [shop]`. The environment commands below (`init`, `release`, `session`, `web`, `stop`, `emergency-stop`, `backup`, `status`) run as `npm run research:local-env -- <command>`. That launcher never passes a live mode, authorization reference or provider client secret, and refuses a production identity project. Both collector networks are internal, live mode is disabled, and account-specific trial activation remains on hold.

**Status: proposed, needs owner approval.** Until approved, no `research.trial_deployments` row may be recorded for the local environment, so the database keeps refusing every live trial policy.

## What the procedure proves

`npm run research:local -- release <commit>` builds two esbuild bundles (collector, egress proxy) from `git archive <commit>` against the installed dependency tree. Before bundling it checks that every installed package's version and integrity hash match the commit's lockfile. It then puts the two bundles into an image `FROM` the digest-pinned official Node 22 image, with no npm install and no source tree. The image ID becomes the deployment `build_digest`. Each build gets its own database login, `rw_<commit12>`.

`npm run research:local -- verify <commit> <provider> [shop]` is run by the reviewer **from their own clean clone of the reviewed commit**, not from the operator's checkout. It:

1. Rebuilds both bundles independently and requires them to be byte-identical to the build record. Bundles are reproducible: two builds of the same commit produce the same bytes, which E06 checks.
2. Requires the bytes inside the running containers (`sha256sum` via `docker exec`) to equal that rebuild.
3. Requires the running image ID to equal the recorded build digest.
4. Checks the runtime configuration of both containers:
   - exact networks: collector on `collector-internal` only; proxy on `collector-internal` and `egress`;
   - read-only root filesystem, all capabilities dropped, `no-new-privileges`, user `node`;
   - no mounts, ports, extra hosts or host namespaces;
   - `NODE_ENV=production`, with the proxy required;
   - environment variable *names* restricted to an exact allowlist, so simulator, fixture, dev-identity and operational secrets are refused;
   - one provider, matching the egress allowlist.
5. Prints an attestation record whose SHA-256 becomes `attestation_reference` (`local-verify:sha256:…`).

Tests E05 (drift rejection), E06 (reproducibility) and E07 (real Docker isolation) cover this. A rehearsal on this Mac at commit `ebe5c81a` verified with zero problems, and a wrong-provider verify failed as expected.

## Why this is an exception

The hosted rule requires a trusted control plane, separate from the application identities, to attest the running artifact and inject the release login. On one Mac:

- The reviewer and the operator share one Docker daemon. Anyone with Docker access could alter a container after verification. Secrets passed as container environment are visible to `docker inspect` for any user who can reach the daemon.
- The Docker Desktop VM, the macOS kernel and the official Node base image are trusted, not reproduced.
- The Explorer and identity broker run as host processes from a clean release worktree. Only code, not a network control, keeps them from reaching providers; neither holds a provider secret.
- Collector-to-database traffic stays on the private Docker network and is not TLS-encrypted.
- If the reviewer is the owner, the review is self-attested. A second person running `verify` from their own clone lowers this risk but does not remove the shared-daemon risk.

## Proposed scope (for approval)

1. Only for these named disposable test accounts: Zoho organization "Threadflo Test Textiles" and the Shopify development store "Threadflo Test Textiles". Razorpay test mode, the Shiprocket test company, Delhivery staging and the Meta sandbox would be added by name, one at a time.
2. One provider per session. Each `trial_deployments` row expires within 24 hours. A rebuilt or changed image means a new login, a new verification and a new row.
3. `verify` runs from the reviewer's clean clone immediately before enrollment and again before collection. Recording the deployment requires that the reviewer is named in the approval record.
4. Never for real merchant data. Merchant research still requires the hosted attestation path.
5. Revocation works without the collector. `npm run research:local -- emergency-stop` stops the collector and proxy, revokes every approval and deployment row, withdraws the global live reference and disables the release logins. Provider-side grants are then revoked in each provider console.

If you approve, reply: *"Approved local release-verification exception for the named disposable accounts as documented."* Name the reviewer, or say that you will review yourself.
