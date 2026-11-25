# Actual connected amendment integration evidence

See [checkpoint and limits](../../production-amendments-checkpoint-2026-11-24.md).
All records are fictional. No browser storage/auth state or merchant documents
are included. Screenshots are the actual operational application at390 ×844;
they are transaction evidence, not a claim of exact Figma sample-data parity.

- `production-ui-trace.json`: original UI commands, protected unissued edits and
  actual responses. Stable operations survive interrupted test runs.
- `actual-flow.json`: original completed Production command/result journal.
- `connected-results.json`: actual Sales commands, all18 Sales capture names,
  console/HTTP limitations, exact final stock and invoice/payment facts.
- `SO-*`, `PRD-*`, `JI-*`, `JR-*`: actual Production journey and lost-final-reply
  recovery. `connected-order-*`: actual allocation, invoice and handover journey.
- `connected-production.log`, `connected-sales.log`: final successful runs.
- `allocation-boundaries.log`, `native-allocation-boundaries.log`: actual SQL
  guard/replay/release/split tests on PGlite and native PostgreSQL.
- `migration-chain.log`, `catalog-security.log`: final full migration chain and
  private invoker/column-only quantity permission inspection.
- `sales-domain.log`, `production-regression.log`, `optimized-build.log`,
  `types.log`, `lint.log`, `matrix-tests.log`: final named regression checks.

Reproduce from a **new empty** explicitly named loopback fixture, run the
prerequisite-only seed with `--seed`, start the actual local Next server, then
run `sales-production-connected-ui.cjs` and
`sales-v2-production-bridge-connected-browser-tests.cjs` with the same dedicated
database/output namespace and installed Chrome `CHROMIUM_PATH`. Retain the
original journals when resuming; never reset workflow history.

Run `npm run test:sales:v2:production-edits` for the isolated SQL boundary suite.
That unit suite explicitly seeds one issued-work boundary case; it is not
substituted for the separate unseeded browser→API→database operational journey.
