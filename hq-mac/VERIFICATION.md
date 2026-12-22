# Mac companion verification · 6.0.0

December 13, 2026. Tested with the private HQ source revision 55eea134258d3c233598a1f7ecb54683bbff49f9. Follow the commands below to reproduce checks. All fixtures use temporary checkouts and simulated agents.

```bash
bash build-engine.sh
node precheck.mjs
node --test --test-concurrency=3 test.mjs *.test.mjs
```

With the matching Control Room source and dependencies, run these from this folder.

```bash
node integration.cjs /path/to/control-room --objective-only
node integration-plan.cjs "$PWD" /path/to/control-room
```

The companion suite covers lost acknowledgements, changed readbacks, retry after restart, sensitive patch withholding, different patch bytes, PR overlap and unavailability, active assignments, dependency detection, stale previews and commit pinning. The site suite exercises authenticated routes, user isolation, digest checks, original history, duplicate writes and withdrawal. The integration tests exercise the browser bridge JavaScript, two components with three reviewed drafts, patch readback and withdrawal before approval.

Linux testing uses JavaScriptCore, simulated provider command lines and an in-memory database. The upgrade harness substitutes Mac build, signing and launch commands. Native Swift compilation, login, production GitHub connector responses and end-to-end operation require the installed Mac. The installer builds the native app and runs offline preflight checks before switching versions. No real model account usage is required for these tests.
