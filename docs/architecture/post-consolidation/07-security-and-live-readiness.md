# 07 — Security and live-access readiness

Scope: before any real merchant data is collected. No secret value was printed, copied or reproduced during this audit.

## 1. Threat model (assets → actors → paths)

Assets: provider credentials (OAuth refresh tokens, static API tokens), merchant customer PII (names, phones, addresses in orders/shipments), financial records (payments, settlements, vouchers), original documents and images, derived intelligence, model training data.
Actors: external attacker, compromised web tier, compromised worker host, malicious/curious operator or researcher, other tenants, provider-side compromise, third-party AI processors.
Paths: OAuth callback/ingress logs, web-tier SQL, direct DB access, export/download, worker egress, backups, cross-tenant analytics, AI API calls.

## 2. Status of previously documented risks in the consolidated source

| ID | Risk | Status at `b38dd7b2` | Evidence | Severity (if live) | Release dependency |
|---|---|---|---|---|---|
| S-01 | Research web-role actor impersonation | **Mitigated** by broker-verified ES256 ticket; web actor setting ignored in unmarked store. Residual: identity deployment must be independently checked | `23-final-security-review.md` row 1; research migration `007` | High → Medium | Gate 2+ |
| S-02 | Provider evidence-origin authenticity | **Mitigated**: web role cannot write records/versions/observations/checkpoints; only worker role under lease/epoch | `23-…` row 2 | — | — |
| S-03 | Direct SQL access to native payloads/originals | **Mitigated**: column grants, named read functions, masked projections, audited reveal | `23-…` row 3; migration `009` | — | — |
| S-04 | Sensitive/export permissions | Mechanism done; **who may hold `sensitive`/`export` in production is undecided** | `13-…` "Unresolved business decisions" | High | Gate 3 (D-10) |
| S-05 | Credential rotation concurrency | **Mitigated** by reservation journal; residual: refreshed tokens discarded after a disconnect race remain valid until expiry | `15-…` remaining risk 6 | Low | Runbook |
| S-06 | OAuth callback security | Mitigated in code; **hosted ingress/proxy/APM query-string redaction unverified** | `15-…` risk 3; `23-…` §OAuth ingress | High | Gate 2 (hosted canary test) |
| S-07 | Worker isolation / host compromise exposes all leasable credentials | Open by nature; mitigated only by deployment (dedicated host, no inbound, egress proxy) | `15-…` risk 2 | High | Gate 2 |
| S-08 | Provider revocation failure | Envelope destroyed after 5 failures, provider token may remain valid → manual revocation required | `15-…` risk 5 | Medium | Runbook + alert |
| S-09 | Secret custody | Research: Keychain locally, worker key unrecoverable by design. **Hosted secret store not chosen** | `15-…`, `17-live-research-checklist.md` | High | Gate 2 |
| S-10 | Egress restrictions | Proxy destination set empty, collector networks internal; live mode disabled | completion README §Merchant Meta and live research | — | Gate 2 enables per tenant |
| S-11 | Tenant isolation (operational) | Enforced in server code + SECURITY DEFINER RPCs; RLS deny-all to clients. **No machine-checked inventory that every route resolves the actor** (heuristic could not confirm 183/270 routes because they delegate) | `lib/server/operational/authz.ts:52`; [01 §2.1](01-existing-system-architecture.md) | High if any gap | Gate 3 |
| S-12 | Operational credential stores weaker than research | Three env keys; `keyFromEnv` accepts any passphrase and derives with one SHA-256; no key id → no rotation; tokens decrypted in the Next web runtime | `lib/integrations/accounting/crypto.ts:7-21`; `lib/integrations/meta-ads/meta.ts:28,154`; `lib/bridge/security.ts:97` | Medium (High for Meta/Zoho read tokens with PII scope) | Gate 3 (move read creds to Connect) |
| S-13 | Merchant consent | Trial/live approval records require tenant consent and retention (`015`, `017`); **no merchant-facing consent capture or record of purpose/capabilities** | `23-…` row 5 | High | Gate 3 |
| S-14 | Data retention and deletion | Mechanism (`delete` scope, purge) exists; **no default retention per merchant agreement** | `13-…` | High | Gate 3 |
| S-15 | Cross-tenant intelligence/model training | No technical control prevents an operator from pooling tenants in analysis or vision datasets; vision eval manifests are per business but training scripts (`scripts/train-dino-specialists.py`, `prepare-qwen-lora.ts`) are not consent-aware | `scripts/` | High | Gate 3 policy, Gate 5 technical |
| S-16 | Third-party AI processors | OCR/vision send documents/images to OpenAI and Google Document AI (`lib/server/ocr-service.ts`, `vision-provider.ts`) | env `OPENAI_*`, `GOOGLE_DOCUMENT_AI_KEY` | Medium | Disclose in consent (D-09) |
| S-17 | Providers without read-only credentials | Delhivery `readOnlyCredentials: "no"`, Shiprocket `"unknown"`, Meta `"unknown"`; allowlist is the only guard | `adapters/delhivery.ts:139`, `shiprocket.ts:162` | Medium | Gate 2 per provider |
| S-18 | Meta business-field check | `business` field requires `business_management`; portfolio match may be impossible with `ads_read` | `provider-trials/first-trial-findings.md` | Medium | Gate 3 for Meta |
| S-19 | Hosted CI unavailable | GitHub billing blocks all jobs | completion README | Medium (process) | All gates |
| S-20 | Background drain without scheduler | Cloud worker route needs an external scheduler with the bearer secret; none defined | `app/api/bridge/cloud/worker/route.ts`, `vercel.json` | Low | Infra |
| S-21 | Environment naming | `workers/ai/README.md` example labels a specific hosted Supabase project ref as `staging`; confirm the classification of every hosted project before any worker points at it | `workers/ai/README.md` | Medium | Infra |

## 3. Zoho test credential exposure

- Record: `docs/integrations/research/provider-trials/zoho-us-first-trial.md` on `claude/research-provider-test-env` (pushed to origin) states the research client secret was shown in the owner's local Terminal and passed through an AI session's context; the owner accepted the risk for a disposable test client on 29 Nov 2026, with clean-up still open (lines 53–54, 97–100).
- Audit check: the branch's full history was scanned for secret-shaped values in `docs/` and `scripts/research/`; the only pattern hit was a file hash in `docs/ci/evidence/dependency-graph.json` (false positive). **No Zoho secret value found in Git.** The record does contain a Zoho organization id and app configuration, which is why it stays held.
- A Self Client with scope `ZohoBooks.fullaccess.all` (write) was used to seed data; its token was stored in Keychain.
- **Required owner actions:** (1) delete the "Threadflo Research (test)" client and the Self Client in the Zoho API console; (2) delete the Keychain seeding token and research client secret entries; (3) confirm no other copies (shell history, terminal scrollback logs, notes); (4) treat AI session transcripts containing the value as exposed — the value cannot be recalled from them, so rotation/deletion is the only remedy; (5) record completion in the trial record. No new Zoho trial until done.

## 4. Release gates

| Gate | Data | Must be true |
|---|---|---|
| **G1 Synthetic research** | Simulators/fixtures only | Current state. Research acceptance 28/28; egress closed; no hosted DB |
| **G2 Authorized provider sandbox** | Provider test accounts with fictional data | G1 + per-provider owner approval record (existing `trial_provider_approvals`); dedicated worker host with no inbound access; egress allowlist for that provider only; secret store chosen and used; hosted ingress redaction canary (S-06) passed; revocation tested; backup+restore of evidence DB verified; Zoho clean-up done |
| **G3 Read-only merchant pilot** | Real merchant data, read-only | G2 + signed pilot agreement naming purpose, capabilities, history window, retention and deletion, sub-processors (incl. any AI APIs), no cross-tenant use; consent record in Connect; operator access list with `sensitive/export` holders named (D-10); route-auth inventory passing (S-11); operational read credentials moved to Connect custody (S-12) or the pilot uses only Connect; incident runbook; PII minimization in observed entities (hashed customer refs); hosted CI or equivalent recorded runs |
| **G4 Production synchronization** | Continuous multi-tenant | G3 + monitoring/alerting on run failures, stale data, revocations; retention jobs enforced; key rotation exercised; per-tenant cost/quotas; DPA/privacy policy published; penetration review of Connect ingress |
| **G5 Automated operational actions** | Writes to Threadflo or providers | G4 + authority policies approved per operation; proposals → human approval → apply with audit; provider write scopes separately approved; kill switch; reversal procedures; no write when authority is unknown/competing |

A read-only pilot is not low-risk: Shopify orders and Shiprocket shipments contain customer names, phones and addresses; Razorpay contains payer details. G3 treats it as personal and financial data processing.
