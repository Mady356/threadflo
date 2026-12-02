# Acceptance, install, and what is still manual

Final Bridge readiness is not claimed. The items below are the distribution facts for this branch and the checks that still need a Windows machine, a disposable Tally company, or the release agent's migration.

## Cloud and desktop compatibility

Desktop `bridge-desktop/package.json` and the Rust package `threadflo-bridge` are both `0.5.1`. The desktop unit test pins those to the installer metadata. Heartbeats already report `bridgeVersion`. A paired 0.5.1 device can keep polling this server build. That does not extend to an unpublished correction of `20261127200000`. After that SQL changes, re-run `npm run test:bridge` and `node scripts/bridge-tally-migration-role.mjs` on the published file before calling the pair compatible.

Zoho Books stays a cloud connection. This branch does not send Zoho API calls through the local Rust engine. The desktop only opens `{paired origin}/more/settings/bridge/zoho` in the system browser, falling back to `https://app.threadflo.in/more/settings/bridge/zoho` when no origin is paired.

A previously exposed disposable Zoho client secret was not found in this tree (docs name `ZOHO_CLIENT_SECRET` only). Revocation is an unresolved owner action. Do not mint a new live merchant authorization for this check.

## Merchant install and pairing

1. Install only a build whose version is `0.5.1` and whose SHA-256 was recorded for that exact file. An unsigned file is an internal development build. Windows SmartScreen will warn. Do not click through that warning for a merchant, and do not publish the file as an automatic update.
2. The engine defaults to `https://app.threadflo.in`. A staging computer sets `THREADFLO_BRIDGE_SERVER` to the staging `https` origin before launch. Production pairing, the queue file, and the keychain entries stay on the production origin. Switching the variable does not carry them over. Re-pair on the new origin.
3. In Threadflo, an owner or admin opens the store's Bridge devices screen and creates a pairing code. The code lasts 10 minutes, only its hash is stored, and creating another code retires the previous unused one. Staff cannot create codes.
4. On the computer, choose **Pair this computer** and enter the code. Redemption is single-use. An expired code is rejected. The device is bound to that business and store location.
5. Printers come from Windows discovery and keep working when Tally is closed. Tally is a separate connection: pin the disposable company's name and GUID. A different open company is a review hold, not an automatic retry.
6. Revoking the device in Threadflo archives its printers and stops its jobs. Unpair on the computer forgets that origin's device secret. Do not copy `bridge.json` or `queue.bin` between production and staging.

A Windows VM needs a staging origin the Bridge can reach over HTTPS. Do not ship a Vercel protection-bypass secret in the desktop, and do not open the backend by weakening auth. Loopback HTTP (`localhost`, `127.0.0.1`, `::1`, `print.localhost`) is only for local preview.

## Signing

`bridge-desktop/package.json` sets `signAndEditExecutable` to false. `updates.cjs` returns immediately unless the app is packaged Windows, `dist/release-policy.json` says `signed` with one publisher, and that publisher matches the Authenticode publisher on disk. Development builds do not download updates. The feed host, when signing exists, is `https://updates.threadflo.in/bridge/electron/`.

Do not buy a certificate in this pass, do not disable SmartScreen, and do not point merchants at an unsigned update feed. Until a signing publisher is configured, label the installer **internal development build**.

## Installer

Not produced. This session had no Windows build host. The command on an authorized Windows x64 machine is `bridge-desktop/build-windows.ps1`, which runs the Bridge, Rust, and desktop checks and then `npm --prefix bridge-desktop run pack:win -- --publish never`. Record SHA-256 from the `Get-FileHash` output of that script for the exact `bridge-desktop/release/*.exe`. There is no checksum to publish from this machine.

## TallyPrime acceptance

Not run. No disposable Tally company was available here, and a live merchant company must not be used. Still required on the authorized Windows test environment, against a disposable company only: discovery, GUID binding, ledgers, mappings, historical read-only collection, sales and purchase posting, receipts and payments, refunds and returns, reconciliation, duplicate prevention, wrong-company refusal, and recovery after Tally returns. Re-run the deferred Tally research transport regression there. Do not adopt historical balances or replay historical failed financial writes.

## Physical printer acceptance

Not run. Spooler acceptance and a virtual PDF are not physical output. Still required where the hardware exists: ZPL and TSPL readability, the selected Windows document printer, selected-label and batch, A4 and A5 margins, multilingual glyphs, more than one printer, unplug and reconnect, and an uncertain print that is reprinted only by an explicit audited action.

## Outstanding before merchant distribution

- Release agent publishes the corrected `20261127200000`, and `node scripts/bridge-tally-migration-role.mjs` prints `member=false`.
- Re-run database-backed Bridge tests against that exact schema.
- Authorized staging HTTPS origin, without a protection-bypass secret in the client.
- Windows 10, Windows 11, and the existing Server 2025 VM: clean install, upgrade from the installed 0.5.1, pairing, queue survival, startup at login, tray, credential storage, and restart.
- Disposable Tally company acceptance and physical printer acceptance, as above.
- Disposable or already-authorized Zoho fixture check, plus owner confirmation that the previously exposed disposable Zoho secret is revoked.
- Signed update feed, or a written decision that merchants get a manually installed internal build and no automatic updates.
