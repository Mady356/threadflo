# V5.1 verification record

December 13, 2026 · Threadflo HQ for Mac 5.1.0 · HQ route harness 01329391b049d98e51edf076d5cd431dc4f0211d

## Results

- 110/110 offline Node tests passed on Linux with Node 24 and JavaScriptCore. Coverage includes two correction rounds, checks overriding reviewer passes, fresh reviewer assignment, task isolation, component ordering, explicit independence, rejected replies, receipt changes, duplicate prevention and cancellation.
- The private HQ v8 in-memory route harness and simulated Claude/Codex command line agents completed two V5 assignments, three distinct patches, six starts, nine combined behavior cases and two exact HQ readbacks. The fixture exercised the browser bridge JavaScript in main.swift. Ordinary pickup remained paused. The V5-only run checked process start and exit observations, report files and the follow-up draft.
- The earlier 5.0.1 legacy integration sequence exercised provider authentication diagnostics, V2 draft handoffs, a V3 correction from 630 failures to zero out of 42,917 cases, and the updated V4 stock template. Test agents used synthetic working trees and no real provider accounts.
- Objective tests covered unknown components, commit changes, case-insensitive path collisions, invalid checks, stale approval, blocking duplicate submissions, static checks before a subsequent component, new competing work, lost acknowledgements, wrong readback, changed patch bytes, opt-in correction, stop, timeout, recovery and follow-up text isolation.
- The simulated installer retained the checkout and receipt history, refused to upgrade over pending V1–V5 work, restored the prior app after a forced launch failure and removed the mock installation. Native compilation, launch and signing tools were substituted in this test.

## Review recovery evidence

- Verified both original manifest fingerprints, exact patch digests and reviewer assignments from a stopped two-task V4 archive. Replayed those same patch bytes on a temporary five-file Git fixture using the matching source files. The fixture had a different Git commit and tree, so only the test copy used corresponding fixture metadata. The originals were untouched.
- The saved-batch rehearsal used a simulated 5.0.1 fix receipt consistent with the founder’s report. The actual full review receipt remains on the Mac. The preview started zero model calls. Three simulated launches covered the outstanding Tally review, original-builder gallery correction and independent gallery review. The old gallery failed 7 of 16 cases. The simulated edit passed 16 of 16. Tally matched the committed baseline on 16 of 16 synthetic reports. The combined replay passed all 32 cases.
- The gallery suite uses two mocked queries in JavaScriptCore. The Tally suite compares baseline and candidate outputs with synthetic data and a serialized hash input. These tests do not exercise the database, XML transport, full hash implementation or live latency. No live provider verdict is implied.
- Regression tests cover stale grants, cancellation, changed patches, private-file screening, rejection diagnostics, interrupted recovery, prior-version receipts, duplicate prevention and partial completion. The installation harness also checked refusal during pending local review.

## Boundaries

The new native app has not been compiled or launched on a physical Mac in this environment. V5 has not called live model accounts or written live Inventory or Purchase sessions. The installed app requires an authenticated HQ site consistent with the tested v8 route contract. No hosted release, production access or automatic approval is included.

The synthetic run verifies orchestration and the supplied examples. It does not prove application integration, actual provider billing, production speed, or a specific speedup from concurrency. The app records observed CLI lifetimes. A process running concurrently may be waiting for a provider. Isolated checkouts reduce unintended changes but do not provide complete security isolation.

## Reproduce

From the unpacked directory, run the following offline commands.

```bash
bash build-engine.sh
node precheck.mjs
node --test --test-concurrency=2 test.mjs verification.test.mjs handoff.test.mjs profile.test.mjs cycle.test.mjs batch.test.mjs objective.test.mjs recovery.test.mjs
```

The integration test separately requires a trusted HQ v8 source checkout at the revision above with dependencies already installed. Use Node 24.

```bash
node integration.cjs /path/to/trusted-hq-v8 --objective-only
```

See README.md for the first live drill and the expected results.
