# Authenticated Vision acceptance

This acceptance uses the actual local Next app, Supabase Auth password sessions/JWTs, PostgREST, private Storage, and bounded DINO workers. It is confined to the new disposable local stack at Supabase `http://127.0.0.1:55561` and PostgreSQL `127.0.0.1:55562/postgres`. No HTTP mocks, actor adapters, hosted mutations or private merchant photographs are used. The pre-existing hosted-disposable guard remains the default; local execution requires `POST_PHASE7_AUTH_ACCEPTANCE=1` and both exact local target guards.

Status: **PASS — API/Auth/Storage (23 groups) and strengthened real-cookie browser regression (three groups)**. With `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`, the same strengthened browser runner fails before the isolation fix at `58fe93b` and passes after it at `f74ca518e211cda7eda11daf746c22b4e43afd01`. Before/after runner SHA256 is identical. The API run reached `ISO-1`; its three tested source hashes remain unchanged at the after-fix commit. [Source verification](evidence/authenticated-vision-source-verification.json) preserves those distinct boundaries. The earlier browser pass with the previous backend configuration is retained and qualified, not substituted for the final regression. Hardware camera remains blocked.

The first attempt passed sign-in/security checks before its PostgreSQL checksum connection terminated during initial capture. Root confirmed Docker engine disk I/O errors followed by global shutdown at `2026-11-24T07:07:28Z`. The user then approved restarting the shared engine; root recovered and verified the local stack and Next app, and supplied a new READY before this successful fresh run. The interrupted attempt remains in [initial attempt evidence](evidence/authenticated-vision-initial-attempt.json); none of its incomplete boundaries were carried forward as passes. The runner now records structured partial failure evidence if the connection fails again.

Run from the release-audit checkout after the local stack and Next app are ready:

```sh
node --env-file=.env.auth-acceptance.local --import tsx scripts/vision-signed-in-hosted-tests.ts
```

The env file is ignored and contains only the local stack's keys. Worker subprocesses use that same file only in explicit local mode; the default hosted path still uses `.env.disposable.local`. Local PostgreSQL uses `ssl:false`. Account credentials are saved only to ignored `.env.phase7-auth-ui.local`; keys, tokens and passwords are excluded from checked-in evidence. The final result goes to [authenticated-vision-acceptance.json](evidence/authenticated-vision-acceptance.json), preserving historical `docs/vision` artifacts.

| Boundary | Current result |
| --- | --- |
| Entrypoint refuses local URL without opt-in, a different Supabase port, or a different PostgreSQL port before Auth/DB mutation | PASS, [actual guard executions](evidence/authenticated-vision-target-guards.json) |
| Worker refuses local URL without opt-in, hosted Supabase in local mode, a different PostgreSQL port and a local-queue fixture bypass | PASS, [actual worker guard executions](evidence/authenticated-worker-target-guards.json); no claims or models executed |
| Real Auth sessions for original ten-role matrix plus two fresh blind reviewers and an E2-only inventory actor | PASS (`SEED-1`): 13 real password sessions |
| Direct PostgREST RPC/table/stock-view denial, entity-access RLS, signed-out/forged-JWT and cross-origin refusal | PASS (`SEC-1`, `SEC-2`, `FLAG-1`): 42501/empty RLS rows, 401/401/403 and real flag response |
| Actual private Storage upload/completion, session binding/reopen, explicit full branch denial | PASS (`D1-1`, `BRANCH-1`): five original hashes, private anonymous refusal, same session, otherwise-authorized roles denied in E |
| Region create/edit/remove and stale photo/hash/generation denial | PASS (`D2-1`) |
| Eight actual scoped DINO feature jobs, replay and no automatic Passport | PASS (`D3-1`, later gallery/query jobs): actual CPU DINO workers, published evidence and repeat reuse |
| Gallery save/review/snapshot/retrieval, roles, tenant and branch isolation | PASS (`D4-1`, `D4-2`): old membership/checksum stable; query not_run before feature, then five uncalibrated candidates |
| Identity confirmation/association, explicit product link, bounded commerce read | PASS (`D7-1`, `D7-2`, `D8-1`) |
| Independent Passport approval concurrency, replay, review authority and CAS | PASS (`D9-1`): one concurrent approval applies, other 409; Passport r1→r2, only clothing_profiles changed at that boundary |
| Phase 7 blinded payload, independent decisions, disagreement and different adjudicator | PASS (`P7-1`–`P7-3`): two new unexposed Auth reviewers, exact photograph/source pins, conflict false eligibility, author 403, incomplete roster 409, distinct adjudicator succeeds |
| Source/reference revocation, immutable snapshot and retained review provenance | PASS (`D5-1`–`D5-4/D6-1`, `P7-4`): stale sources excluded, old snapshot unchanged, accepted Passport retained, independent eligibility invalidated with history preserved |
| Checksums of every non-Vision public table: no operational writes beyond declared capture/worker/Passport records | PASS (`ISO-1`): only capture_assets, clothing_profiles, visual_pipeline_runs, product_worker_heartbeats and purchase_photo_cleanup changed |
| Real browser interaction | PASS after provider isolation (`f74ca51`); identical strengthened runner FAIL before (`58fe93b`). Fresh login/focus/mobile expose no forbidden predecision requests; normal manager flow and real-cookie sales 403 pass |
| Hardware camera | **BLOCKED — no actual device available** |
| Real-garment empirical accuracy / saree evaluation | **NOT_RUN / NOT_EVALUATED** |

The Phase 7 extension provisions two new accounts before the checksum baseline. Neither account reads the ordinary gallery, catalogue, model output or prior review history before commitment. Each receives only the blinded roster/session allowlist, retrieves the exact private photograph through its authorized Next endpoint, and records a deliberately scripted, conflicting fixture judgment. The server must record independent provenance with the exact current reference, photograph, region, vector and identity revision pins. Conflict must make eligibility false; a decision author must receive 403 on adjudication, an incomplete roster must receive 409, and a different authorized actor must resolve the exact roster. Decisions and adjudication must not create a Passport, promote attributes or mutate product fields. A later real reference revoke must invalidate eligibility while retaining both decisions and adjudication.

These scripted judgments test authenticated protocol behavior. They are not independent human accuracy labels or evidence that either semantic judgment is correct. Existing real-garment empirical and pilot states remain unchanged.

## Actual browser smoke

The earlier [browser pass](evidence/authenticated-vision-browser-before-operational-backend.json) and [source verification](evidence/authenticated-vision-source-verification-before-operational-backend.json) remain historical evidence. They did not observe global operational hydration because the operational client backend had not yet been set to `supabase`. The [actual corrected-backend probe](evidence/authenticated-vision-blind-network-probe.json) observed `/api/operational/query` before commitment returning the exact source product row with product/title/category/colour/fabric/metadata fields. Workspace bootstrap itself returned only workspace scope metadata. The blinded component's own allowlisted payload remained valid, but `priorExposure=false` did not account for this global request.

The strengthened [before-fix browser regression](evidence/authenticated-vision-browser-before-blind-hydration-fix.json) fails at `58fe93b` on that predecision request, after exercising direct real login, focus and the mobile form. It saves no judgment. The same runner [passes after the fix](evidence/authenticated-vision-browser.json) at `f74ca51`, with no forbidden request or payload failure. It observes from before login and rejects operational query, demo seed, ordinary Vision/catalogue/commerce requests and prior-review history before commitment, while checking actual bootstrap/roster/begin response allowlists. No HTTP mocks or response substitutions are used.

The fix is limited to `lib/os-store-provider.tsx`: it suppresses operational runtime import/loading/mounting and published context on the blinded-review and public Auth routes, including the sign-in redirect window and null pathname. This also removes shared operational cache/focus readers from the fresh blind screen while preserving ordinary commercial routes. The after-run verifies normal manager catalogue behavior and sales-role denial as well as the blind path. Previously downloaded/cached records cannot become unseen, and this change does not abort an already-started commercial fetch or reconstruct prior out-of-system viewing. Independent evidence still requires the isolated fresh-reviewer protocol; no broader independence claim is made.

The Browser plugin was unavailable, so the frontend-testing skill's Playwright fallback was used. No existing actual signed-in Vision browser runner was present; the existing Phase 7 review browser runner uses explicit mocked UI fixtures and was not used for this acceptance. The new runner uses installed Chrome and the same local stack:

```sh
node --env-file=.env.auth-acceptance.local --env-file=.env.phase7-auth-ui.local scripts/vision-phase7-authenticated-browser-tests.cjs
```

The flow under test was real login → catalogue/private photograph → leave unassigned, followed by a newly provisioned reviewer's real login → actual blinded roster → begin/private photograph → save uncertain judgment. A separate real sales login and cookie received 403 from the blinded roster API. The new reviewer was created after `ISO-1` in the same Vision fixture business; the concurrent Sales test used separate fixture businesses and scoped hashes.

| Browser check | Result |
| --- | --- |
| Page identity and meaningful content | PASS: actual catalogue and blinded-review routes, expected headings and nonempty title/content |
| Auth | PASS: Supabase session cookies from the real login form; no `satvaseekr_dev_auth` cookie, token injection or development storage adapter |
| Private source image | PASS: images loaded through actual authorized Next/private Storage paths, not substituted browser responses |
| Blinded data | PASS: fresh reviewer `priorExposure=false`; real roster GET 200; exact roster/begin/workspace-bootstrap allowlists; no operational snapshot, demo seed, ordinary Vision, similarity or prior-history request from before login through judgment commitment |
| Focus and mobile | PASS: focus event and mobile form exercised before commitment with no forbidden request |
| Interaction | PASS: catalogue selection and leave-unassigned state; uncertain decision hides identity-name input; real save returns independent provenance and disables duplicate submission |
| Role denial | PASS: actual sales-cookie review GET 403 |
| Runtime/console | PASS: zero page errors, zero warning/error console entries, no framework overlay |
| Responsive | PASS: desktop 1280×900 and mobile 390×844; blind form has no horizontal overflow |

[Browser evidence](evidence/authenticated-vision-browser.json) records requests/statuses, source hash, fresh fixture actor and decision IDs. Screenshots were visually inspected and copied byte-for-byte for PR review: [catalogue desktop](evidence/authenticated-vision-screenshots/catalogue-desktop.png), [catalogue mobile](evidence/authenticated-vision-screenshots/catalogue-mobile.png), [blinded review desktop](evidence/authenticated-vision-screenshots/blind-desktop.png), [saved uncertain judgment mobile](evidence/authenticated-vision-screenshots/blind-saved-mobile.png). The [screenshot manifest](evidence/authenticated-vision-screenshot-manifest.json) retains original `/private/tmp/threadflo-authenticated-vision-browser/` paths, SHA256 hashes and the earlier-configuration copies. The desktop blind screen shows the source photograph and selected box with only the reviewer's own input fields. The mobile saved screen shows the uncertain judgment and disabled save control without clipping or horizontal overflow. All pictures are authorized checked-in fixtures. These checks verify rendered authenticated behavior; they do not verify a hardware camera or real reviewer accuracy.

Because operational isolation hashes all non-Vision public tables, unrelated local write tests must wait from baseline capture until `ISO-1` completes. The runner emits an explicit baseline marker. A failed or interrupted run does not establish noninterference, and later assertions are counted only when actually reached.
