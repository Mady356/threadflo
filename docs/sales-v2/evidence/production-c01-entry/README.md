# C01 source-entry evidence — 25 November 2026

[Scope, routes, checks and remaining exceptions](../../production-c01-entry-2026-11-25.md).
All data is fictional. No credentials, browser storage or real merchant evidence
are included. Earlier failed captures remain outside Git, not silently erased.
Packaged logs normalize terminal ANSI/carriage returns and trailing whitespace;
the original terminal output remains outside Git.

## Side-by-side review sources

| Exact native reference | Actual application |
| --- | --- |
| [Production C01 `2774:6085`](../../../design-review/production-amendments/PCE01-figma.png) | [Actual shared two-SO/closed raw-job C01](C01-from-actual-Sales-order-0.png) |
| [Same canonical layout](../../../design-review/production-amendments/PCE01-figma.png) | [Unissued linked C01, fictional HTTP](C01-supersedes-O38.png) |
| [Same canonical layout](../../../design-review/production-amendments/PCE01-figma.png) | [Issued linked C01, fictional HTTP](C01-supersedes-F33-issued.png) |

Main-agent inspection used the unscaled390×844 native and application renders.
No sample text was substituted into real records. Figma's32px device-status
strip is preview chrome. Long true references and conditional safety/history
content can increase card/header height; these are documented, not pixel parity.

## Actual API/native PostgreSQL

`connected-results.json` is the final current entry/reload run:8captures,
no page exceptions. Auth/shell alone are intercepted. Operational source and
amendment-context reads are actual Next→native PostgreSQL. Protected before/after
SQL assertions live in `scripts/sales-v2-production-bridge-connected-browser-tests.cjs`.
Direct/reload captures wait for the original context and enabled Edit control,
not just the outer C01 node or its loading skeleton.
Existing original c03 transactions are preserved; this continuation rereads them,
not a fresh recreation of the entire historic journey. Optional naming503s remain
in the packet. See `connected-browser.log`.

## Fictional HTTP UI checks

- `plan-record-results.json`:16current C01/C02/C03 and existing issue-selector
  captures; loading,503, malformed context, retry, no/identified-issued work,
  short viewport, date control and retained incomplete issue draft. Selected
  screenshots are included; these states do not prove database persistence.
- `bridge-results.json`:24planning/receive/source-entry captures, including
  two fulfilment-context traversals into actual C01 React components and
  Back to the exact original fulfilment URL without a write.
  Explicit403/503 and unavailable-source cases are intentional HTTP fixtures.
- `navigation-unit.log`: source-bound Back rejects foreign/external/hidden-action
  targets; no arbitrary redirect.

`full-sales-regression.log`, `production-contracts.log`,
`production-completion-reads.log`, `allocation-regression.log`, `matrix.log`,
`global-lint.log`, `targeted-lint.log`, `types.log`, `build.log` and
`manifest-check.log` record final scoped checks. Old registry baseline verdicts
are not laundered into a new current-head full-system PASS.
