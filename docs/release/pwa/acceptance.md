# Local acceptance evidence

## Browser cache and session audit

| Surface | Policy and evidence |
| --- | --- |
| Service-worker Cache Storage | The allowlist contains precisely `/offline.html`, `/icons/icon-192.png`, `/icons/icon-512.png` and `/icons/maskable-512.png`. Install fetches those URLs without credentials, rejects redirects and unexpected types, and precaches their successful responses. The worker never writes entries during fetch handling. Cleanup is restricted to its versioned names and `satvaseekr-static-v1`. |
| Documents and React Server Components | App navigations are network-first with HTTP cache bypass. Network failures display the public offline document. HTTP app and RSC responses are marked private/no-store by middleware. App Shell hides protected content without verified session state. |
| API routes and bootstrap | API traffic goes directly to the network with route-level auth. Private/no-store applies to the authenticated app middleware response. Workspace bootstrap and screen snapshots live in bounded tab memory. The legacy localStorage read-cache keys and operational snapshot database are purged. |
| Photos, original files, invoices and signed URLs | Private asset URLs, invoice documents, media endpoints and signed URLs are outside the service-worker allowlist. The private thumbnail handler now sends private/no-store. Existing short-lived signed downloads remain outside worker control and retain the existing large-object delivery path. Verify the final signed response's headers at the staging object origin. |
| Customer, supplier and workspace data | Operational read caching is tab-local. Account and business identity changes clear it and remount the account-scoped providers. Company entity selection is checked against the fresh bootstrap on restore. The pre-existing workflow recovery data still lives in explicitly scoped browser storage where needed. Shared-device acceptance must check open tabs and a second account. |
| Authentication | Cold entry verifies the session before opening the workspace. Visible tabs recheck on visibility, connectivity and a periodic timer. A restored page from browser history is covered until verification completes. Explicit sign-out clears the screen and read caches, asks the auth server to revoke the session and removes the browser credentials on transport failure. Same-origin tabs receive a sign-out signal. Failed remote revocation during an outage can leave a server-side session valid until normal expiry. |
| Internal research and integrations | No internal route or response is precached. The release marker is a build identifier only and receives no credentials from the app's check. Existing research authorization, environment and Bridge boundaries are used. |

The browser's auth cookies and deliberate workflow recovery records have different lifetimes from read caches. Original staged invoice and product media may remain in the existing, account-scoped Purchase photo outbox. Purchase and Sales drafts and immutable operation recovery requests can also remain on the device. Shared or unmanaged profiles need OS/browser profile isolation. Clearing all site storage discards these unsynced records, so resolve uncertain operations and complete or hand off drafts first.

## Repeatable checks

Use Chrome or Chromium with the production build on the loopback interface. Browser plugin not available. Playwright uses the existing repository dependency.

```sh
NEXT_PUBLIC_SATVASEEKR_APP_ENV=staging npm run build
NEXT_PUBLIC_SATVASEEKR_APP_ENV=staging npm run start -- --hostname 127.0.0.1 --port 3239
PWA_TEST_URL=http://127.0.0.1:3239 CHROMIUM_PATH=/path/to/chrome node scripts/pwa-pilot-browser-tests.cjs
```

For connected checks, run a separate loopback build with an authorized local fixture backend. Point the test at two existing synthetic owners in the release team's private fixture file.

```sh
PWA_CONNECTED_TEST_URL=http://127.0.0.1:3243 \
PWA_FIXTURE_AUTH_ORIGIN=http://127.0.0.1:55721 \
PWA_FIXTURE_IDENTITIES=/private/path/to/synthetic-identities.json \
CHROMIUM_PATH=/path/to/chrome node scripts/pwa-pilot-connected-tests.cjs
```

The public browser script checks manifest identity, registration and control, the explicit cache allowlist, legacy migration and unrelated cache preservation, unauthenticated response headers, offline navigation and recovery, a changed release with the same worker, dirty form protection, a failed release check and refresh in only the tab that requested it. It also exercises Apple instructions and dismissal in an iPhone viewport and a synthetic install event in an Android profile. An emulated device or synthetic prompt cannot verify an actual installed app or OS API.

## Observed local results

| Check | Result |
| --- | --- |
| Production build and typecheck | PASS. The production build completed with existing repository warnings. |
| PWA browser suite | PASS in desktop Chrome. The install manifest and Apple metadata were present in the document head. Chrome accepted the manifest. The service worker activated, excluded private and queried URLs, preserved the unrelated cache, and served the offline page. The release endpoint was changed without changing the worker. The waiting draft stayed open, the failed release check preserved the current tab, and the confirmed refresh affected only the requesting tab. |
| Install guidance | PASS with iPhone and Android Chromium profiles. The displayed iPhone guidance stayed clear of the Log in control, dismissal migrated, and the V3 Settings entry remained available. A synthetic Android event exercised the install button callback. |
| Connected synthetic browser | PASS for two owners in different organizations on the local parity backend. Verified password login, reload and Settings access, Cache Storage after authenticated bootstrap and RSC, simultaneous-tab logout, account/workspace replacement, offline recovery, removal of access after the browser session was cleared, and logout while offline. This test exercised browser mode. |
| Actual desktop installation | PASS on macOS Chrome with a disposable headed profile. Chrome installed the app, opened a real app window and reported the standalone display mode. The test uninstalled it afterward. |
| Browser workflow fixtures | PASS for the Purchase receipt distinction, confirmed record and Bridge label request. The Sales checkout fixture passed 28 scenarios, including uncertain operations and explicit recovery. Issued Sales invoice views and Production intake selection fixtures passed. These suites intercepted operational responses. |
| Capture, documents and security regression suites | PASS for Smart Capture recovery and photo-sequence checks, receipt PDF generation, six isolated database sharing checks, cache migration and scope, and auth session persistence and revocation fixtures. The Smart Capture browser suite reached permission denial, file retention and synthetic camera stream cleanup, then stopped at the Purchase-specific file picker. Actual phone camera, sharing and barcode behavior remain open. |

## Platform matrix

| Target | Automated browser / emulation | Actual device or packaged browser | Installed stand-alone |
| --- | --- | --- | --- |
| Android Chrome | Chromium Android viewport and synthetic install event covered by the browser script | NOT_RUN | NOT_RUN |
| Android installed PWA | Install button handling covered by the browser script | NOT_RUN | NOT_RUN |
| iPhone Safari | Chromium iPhone viewport and Safari-specific instructions covered by the browser script | NOT_RUN | NOT_RUN |
| iPhone home-screen PWA | Manual checklist | NOT_RUN | NOT_RUN |
| iPad Safari and home-screen PWA | Manual checklist | NOT_RUN | NOT_RUN |
| Desktop Chrome or Edge | PASS local Chrome via Playwright. Edge NOT_RUN | PASS headed macOS Chrome install. Edge NOT_RUN | PASS for install and standalone launch on macOS Chrome |

## Release compatibility and limitations

- The PR includes corrected release base `e41697576f9389f84474e1ffe9041ccdd795444f`. Final connected acceptance must use that source and the corresponding corrected operational schema. The connected parity backend and corrected migration rehearsal use separate databases. The parity backend did not have the correction in its migration ledger, and its accounting outbox function differed from the rehearsal database. The release team reports a separate 25-state Purchase pass on the corrected rehearsal. Full PWA workflow acceptance against that same schema, plus the in-account business picker and physical device checks, remains open. Use the corrected schema with this branch integrated and repeat the workflow and auth matrix. The PWA diff adds no migration changes. [Corrected release checkpoint](../pilot-rc-5f509e81/bridge-pwa-checkpoint.md)
- Worker tests do not require a database. Route-intercepted operational browser fixtures exercise the existing UI and recovery code with fictional responses, so they provide no evidence of persistence or merchant compatibility.
- Browsers may evict public cache data. Keep normal HTTP versioning for Next static assets and retain previous immutable assets at the hosting layer during cutover where possible. When an older route cannot load, resolve the current operation or check its saved status in a fresh tab before manually refreshing the affected tab.
- Worker upgrades from the original version take effect after the last old controlled window closes. Reopen the app to confirm offline navigation and ensure the legacy cache is gone. Release rollout should preserve old-client API compatibility through that window. The series does not schedule uploads, writes, or reminders in a background worker.
