# Threadflo Bridge implementation status

Status: development implementation on `main`; isolated Windows/Tally acceptance
and production release gates remain open.

## Implemented

| Area | Current implementation |
| --- | --- |
| Desktop | Electron window/tray with a sandboxed local renderer and narrow preload API |
| Native engine | Rust sidecar for credentials, encrypted queues, cloud polling, Windows printing and Tally transport |
| Versions | Desktop, installer metadata, Rust engine, heartbeat and diagnostics use Bridge `0.2.0` |
| Printing | ZPL/TSPL labels plus A4/A5 data-only documents through compatible Windows drivers; uncertain submission stops for review |
| Tally identity | Explicit company selection and GUID fencing on dispatch, execution and response application |
| Tally reads | Companies, masters, receipts, and exact sale/purchase read-back by stable REMOTEID |
| Tally writes | Supported sales/purchases use `threadflo-{localId}`; ambiguous writes are never automatically resent |
| Reconciliation | Zero match unlocks explicit retry; one match links; multiple/conflicting matches stop for review |
| Diagnostics | Desktop/native version, Threadflo server/environment, paired device, Windows version, Tally reachability, company/GUID and last heartbeat; no secrets |
| CI | Relevant pull requests and Bridge changes on `main`; Windows x64 MSVC engine, NSIS installer and SHA-256 artifact |

## Acceptance still pending

- Installation, tray, startup, scaling and secure-storage behavior on Windows
  10/11 x64.
- Real TallyPrime XML behavior against a disposable company, including sales,
  purchases, zero/one/multiple REMOTEID read-back and forced timeout/restart.
- Physical ZPL/TSPL label and Windows-driver A4/A5 output.
- Network interruption, Tally shutdown, device revocation, company replacement
  and printer unplug/reconnect behavior on Windows.
- Upgrade/rollback behavior of the development installer.

## Production release gates

- Staging acceptance evidence for the items above.
- Explicit review/deployment of Bridge database migrations; no test command
  deploys them.
- Windows code signing, SmartScreen reputation, signed update feed and rollback
  validation.
- Production configuration and dependency/security review.
- Authorised live-accounting and physical-printer sign-off.

## Safety boundaries

- A connection scope freezes provider, mode, device, host, port, company and
  company GUID. Changed scope blocks dispatch and result application.
- Timeout, interruption, HTTP uncertainty, incomplete response and oversized
  response cannot automatically retry a financial write.
- Reconciliation is a read-only, GUID-fenced query for the original REMOTEID.
- OS queue acknowledgement is not a claim of physical print completion.
- Secrets remain in server-side encrypted storage or the OS credential store and
  are excluded from desktop diagnostics.

ODBC, Success ERP data exchange and additional accounting providers are not part
of this acceptance pass.
