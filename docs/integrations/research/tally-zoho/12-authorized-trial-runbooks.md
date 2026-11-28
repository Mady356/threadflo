# Authorized Windows and Zoho trials

For the integrated candidate, follow the narrower approval, enrollment and trial procedures in [Isolated first-trial setup](../integration/first-trial-environment.md). The material below records the original #51 transport review and device setup.

These are owner-executable procedures for an isolated trial. Both require a new approval identifying the test environment, principal, exact source account or company, datasets, time window and retention. Use only newly provisioned test credentials. The linked draft contains the transport under review. [Draft PR #51](https://github.com/Mady356/threadflo/pull/51).

## Windows Bridge with a disposable Tally company

1. Use a fresh Windows 11 x64 VM with an isolated Windows account, Node 22, Git, stable Rust MSVC x64 and Visual Studio Build Tools with the Desktop development with C++ workload and Windows SDK. Keep the VM separate from merchant data and devices. The installer uses Electron and a Rust sidecar. Record the OS build with `Get-ComputerInfo | Select-Object WindowsProductName,WindowsVersion,OsBuildNumber,OsArchitecture`.
2. Use TallyPrime 7.0 stable as the proposed initial test pin, with its exact maintenance build recorded from **F1 → About**. This is a trial target and has no research certification yet. If the owner has an existing approved isolated edition, record that exact build and rerun the full matrix there. Restore only a synthetic/disposable company. In **F1 → Settings → Advanced Configuration**, enable the TallyPrime HTTP server on port 9000. Keep access on the same computer and block inbound access from the LAN. From PowerShell run `Test-NetConnection 127.0.0.1 -Port 9000` and expect `TcpTestSucceeded = True` only while Tally is running. [TallyPrime XML integration](https://help.tallysolutions.com/xml-integration/) · [TallyPrime release notes](https://help.tallysolutions.com/tallyprime-developer-release-notes/).
3. Build the reviewed research transport code at `20c293952c86679475e8f31854b105c4ee6c368f`, or at the subsequently approved combined SHA when Agent 1's integration lands. Use the resulting **local development installer** and retain both hashes with the exact source SHA. Building and installing on the trial VM stays pending until approval and a working Windows runner. Once a later combined SHA is approved, substitute it in these commands.

   ```powershell
   git fetch origin codex/tally-bridge-transport-review
   git switch --detach 20c293952c86679475e8f31854b105c4ee6c368f
   git rev-parse HEAD
   git status --short
   rustup default stable-x86_64-pc-windows-msvc
   .\bridge-desktop\build-windows.ps1
   Get-ChildItem bridge-desktop/release/*.exe | Get-FileHash -Algorithm SHA256
   Get-ChildItem bridge-desktop/release/*.exe | Get-AuthenticodeSignature
   Get-FileHash bridge-agent/src-tauri/target/release/threadflo-bridge.exe -Algorithm SHA256
   ```

   Expect a clean checkout, successful tests, an x64 NSIS installer and an x64 release engine. The internal development build is unsigned. Record the expected development signing status and compare the executable hashes again before use. No production installer or automatic update channel is needed.
4. In the isolated server, apply the reviewed migrations only with the separate trial authorization. Set up the runtime and cleanup logins and prove the scheduler runs with Bridge offline. Keep the channel off until Agent 1's issuer/verifier, raw-read controls and provider-origin decision are approved. Set the Bridge runtime's `BRIDGE_TALLY_RESEARCH_ENABLED=1` only for the authorized window. Configure the isolated research services with `RESEARCH_LIVE_MODE=authorized`, the approved `RESEARCH_LIVE_AUTHORIZATION_REF`, and the single `RESEARCH_LIVE_PROVIDERS=tally.bridge` entry, plus an active matching recorded provider authorization. The separate worker uses `RESEARCH_TALLY_BRIDGE_ORIGIN` with the exact staging HTTPS origin and the independently configured proof issuer. No fixture/dev identity switches should be present.
5. Launch the installed Bridge from the trial PowerShell context. Fully exit any earlier tray process so the new process inherits the environment. Replace the staging origin and executable path with the approved values. Confirm the displayed server, device and build hash after launch.

   ```powershell
   $env:THREADFLO_BRIDGE_SERVER = 'https://approved-bridge-staging.example'
   $env:THREADFLO_BRIDGE_TALLY_RESEARCH = '1'
   Start-Process -FilePath 'C:\path\to\Threadflo Bridge.exe'
   ```

6. As the isolated business owner/admin, create a one-time pairing code for the intended store and enter it in the fresh Bridge profile. Verify that no bank, operational posting, printing or stock task is queued and automation remains paused. Use the approved test connector with server-side confirmation of the exact ERP connection, device and business. If the available setup flow enables posting, stop before that step and have the staging operator provision a paused test connector. Verify the trusted saved host is `127.0.0.1`, the port is `9000`, and the exact company name and GUID match the disposable company's read-only diagnostics. Record these IDs in the restricted trial record.
7. Establish the separate research tenant with its explicit operational business mapping and consent record. Give the named trial researcher the tenant scopes `read`, `manage` and `import` for connection and initial collection. Keep `sensitive` and `export` withheld for the first scan. Issue an expiring queue grant for the exact tenant, business, device, connection and GUID. Generate a fresh 32-byte base64url `bridge_read_token` in the trial secret service. Store only its SHA-256 in `bridge_research.grants.token_hash`. Seal the bearer directly into worker-only credentials. The adapter connection fields are `erp_connection_id`, `device_id`, `company_guid` and `as_of`. Enter those exact public identifiers through the approved connection flow. The bearer must never be entered into the browser or copied into a ticket.

   An authorized database operator can issue the grant with these psql variables. Supply only the digest to the database. Keep the issued grant ID for revocation.

   ```sql
   INSERT INTO bridge_research.grants
     (token_hash, approval_reference, tenant_id, business_id, device_id, erp_connection_id, company_guid, expires_at)
   VALUES (:'token_sha256', :'approval_ref', :'research_tenant_id'::uuid, :'business_id'::uuid,
           :'device_id'::uuid, :'erp_connection_id'::uuid, :'company_guid', :'grant_expires_at'::timestamptz)
   RETURNING id, expires_at;
   ```
8. Run **Health** in the Explorer. Expect the saved company and read-only capability. Try the wrong test company and a foreign test tenant separately and expect scope refusal with no raw result. Reopen the approved company. Capture pre-trial Tally daybook and stock summaries for the fixed date window, and capture counts and normalised content hashes of operational posting, stock and accounting records in the isolated database.
9. Seed the disposable company with a few vouchers on one approved day and no other voucher history. Set `as_of` to that date. Collect the company dataset and use **Collect (full)** for vouchers. Tally reads all eligible history through `as_of`, so keep the approved source scope as small as the seeded company. Require a completed run, correct GUID, expected voucher IDs, an observed source window, byte/hash continuity and only the allowed Export kind. Inspect native evidence only through an approved audited raw-evidence view as a separately authorized reader. A normal researcher should see masked values. Save only approved, redacted IDs and digests in the acceptance record.
10. Repeat the same collection when no posting is occurring. Compare row IDs, native hashes, nested allocations and evidence provenance. Expect no duplicate evidence for identical rows. Turn off Tally, then stop the agent in a separate attempt. Observe an incomplete/retry state and prior complete evidence. Restart both within the job lifetime, retry and verify a new lease. Repeat while restarting the worker. On disposable data only, switch to the wrong company during a read and interrupt a result upload over the isolated network. Require the incomplete/source-change or fenced retry outcome and compare the original complete result. [Consistency limits](11-bridge-transport-review.md#tally-scan-consistency).
11. Start one final read, revoke the grant or withdraw the research permission during the attempt, then verify no later dispatch, stored result or retrieval. The isolated database operator can revoke the grant with `UPDATE bridge_research.grants SET revoked_at = clock_timestamp() WHERE id = :'trial_grant_id'::uuid AND revoked_at IS NULL;`. Disconnect in the Explorer and unpair the staging Bridge from the business. Restart the agent without the research environment switch and disable the server flag. Remove the worker credential.
12. With the device and worker offline, let the independent pruner run. An authorized operator can use the following aggregate-only checks. Expect no raw result rows for the revoked grant and a recent heartbeat. Compare the Tally daybook, voucher counts and stock summaries before and after, and compare the operational posting, accounting, stock and print counts and content hashes. Record zero new writes and any platform, driver or company-specific behavior. If installation, the physical spooler or Tally verification fails, keep test-device acceptance open.

   ```sql
   SELECT checked_at FROM bridge_research.cleanup_status;
   SELECT count(*) AS retained_trial_results
   FROM bridge_research.jobs
   WHERE grant_id = :'trial_grant_id'::uuid AND reply_xml IS NOT NULL;
   ```

## Zoho Books research OAuth and sandbox

1. Obtain separate owner approval for the exact data centre, sandbox organization ID, seed data, datasets, retention and revocation window. Use an empty disposable organization or a Zoho Books Sandbox with approved test-only content. Zoho lists Sandbox as early access. A sandbox copied from production could carry merchant data, so verify the data and access before using it. The named Zoho trial user should be able to see only the approved test organization. Stop if Zoho's authorization chooser or authenticated organization response shows any real organization. [Zoho Books Sandbox](https://www.zoho.com/books/api/v3/sandbox/).
2. Register a new **server-based** OAuth application in the correct Zoho data centre. Register the exact staging HTTPS callback for `/api/internal/research/oauth/callback`. Set the same full URL in `RESEARCH_OAUTH_CALLBACK_URL`. Never reuse the operational accounting client. For India use `ZOHO_RESEARCH_CLIENT_ID_IN` and `ZOHO_RESEARCH_CLIENT_SECRET_IN`. For other supported data centres use the adapter suffix `COM`, `EU`, `AU`, `JP`, `CA`, `SA` or `AE`. Configure the client ID in web and worker environments where needed, and the secret only in the separate worker. Keep the worker's private credential key and DB login out of the web process. [Zoho Books v3 OAuth](https://www.zoho.com/books/api/v3/oauth/).
3. Use the shared authorized gate for only `zoho.books.<dc>` and the recorded trial reference. The current v3 adapter permits only its reviewed accounts and API origins for that data centre. If the sandbox reports a different API origin, stop and review a fixed-origin adapter change before proceeding. Use the Explorer's OAuth flow so the shared foundation supplies state, S256 PKCE and exact callback validation. Request offline consent with the reviewed `ZohoBooks.<module>.READ` scopes for settings, contacts, invoices, customerpayments, creditnotes, salesorders, purchaseorders, bills, debitnotes, vendorpayments, expenses, banking and accountants.
4. Check the effective permissions returned by the provider. Reject missing, unknown, incomplete or write-capable scopes, an unexpected data centre and a missing refresh grant. The adapter fails closed if Zoho does not return effective scope evidence. Act on authenticated organization choices only. Confirm the exact sandbox organization ID before finalizing. Start with organization discovery and a one-day range containing a synthetic invoice. Confirm requests stay on the approved origin and organization and successful business calls are reads. Any real scope coverage or inventory/plan entitlement is measured on this trial.
5. With separately approved document permission, fetch a seeded document and compare its returned bytes and SHA-256 with the sandbox source. Confirm a researcher without document or sensitive permission cannot obtain it or the masked source fields through preview, exports or comparison. Keep native financial reports and additional Zoho Inventory endpoints pending provider verification. [Research limitations](09-limitations-coordination.md).
6. Exercise access-token expiry, a stale worker epoch and a concurrent refresh across two workers. Confirm one provider refresh owns the credential lifecycle for the connection and another contender cannot overwrite it. The current foundation checks epochs and permanent organization scope, but still needs cross-worker refresh serialization before this step can pass. After disconnect, verify provider-backed revocation and denial of any next read. Remove secrets, purge trial evidence as authorized, and record the outcome by data centre and organization.

The remaining access inputs are an approved isolated Windows VM with licensed TallyPrime and a synthetic company, the staging Bridge and issuer configuration, and a separate Zoho OAuth app registration plus approved sandbox credentials and organization. No real provider access was used for this review.
