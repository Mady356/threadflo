# 05 — Security

Reviewed against `docs/integrations/research/23-final-security-review.md` and the code it names. Controls were not rebuilt.

| Audit id | Checked | Result |
| --- | --- | --- |
| S-01 actor impersonation | `lib/research/identity.ts` requires ES256, issuer, audience, subject, session and time bounds. `issue_actor_ticket` is broker-only. `withActor` refuses a mismatched ticket. | Still mitigated. Hosted broker acceptance is still open. |
| S-02 evidence fabrication | `guard_web_evidence` still blocks the web role from provider records, versions, observations and checkpoints. | Still mitigated. |
| S-03 raw SQL reads | Column grants and masked reads were not loosened. The new projection role cannot select credential columns. | Still mitigated. |
| S-05 rotation races | `refreshUnderReservation` is unchanged. | Still mitigated. |
| S-11 route inventory | `npm run research:route-inventory` walked all 270 `app/api` routes and the modules they call. Counts are in `route-auth-inventory.json`. | See below. |

## Route inventory

| Authentication | Routes |
| --- | --- |
| session (`requireAuth`, `requireOperationalActor` is separate, or `auth.getUser` / sign-out) | 110 session + 90 operational actor |
| operational actor | 90 |
| device credential (Bridge) | 38 |
| operator allowlist (Living Map) | 9 |
| bearer secret | 7 |
| research broker | 4 |
| webhook signature | 1 |
| retired 410 | 2 |
| no actor check after call-path read | 9 |

The nine are pre-existing and were not rewritten:

- `POST /api/auth/register` returns 400 and does not create an organization.
- `POST /api/invoices/read`, `POST /api/invoices/confirm`, and the four `/api/ocr/*` routes call the OCR helper with no session check. Confirm validates a payload; the OCR routes can invoke a configured provider. This is the important gap.
- `GET /api/visual-decomposition/similarity` and the fixture annotation route read local fixture files.

A route was not marked session because it contained the word auth. Webhooks and workers stay on their own mechanisms.

## Credential format

`lib/integrations/accounting/crypto.ts` still writes `v1:` unless `TOKEN_ENCRYPTION_FORMAT=v2`. v2 needs `TOKEN_ENCRYPTION_KEY_ID` and `TOKEN_ENCRYPTION_KEYS=kid:<32-byte base64>`. Passphrases are rejected for v2. `decryptSecret` reads v1 and v2. `reencryptPlan` counts versions and does not decrypt or write. `scripts/integrations/reencrypt-tokens-dry-run.mts` prints that plan. Hosted ciphertext was not rewritten. Callers that pass an explicit key still write v1.

## Projection role

`connect_projection` may execute `pending_evidence(limit)` and `acknowledge_evidence(id, receipt)` only. It is not a member of `research_worker` and is not the Supabase service role. The worker does not use the operational service role.

## Standing schedules

Materializing a due schedule is allowed only when the new run copies that schedule's requester, connection, tenant and dataset. That is a standing order, not a new provider intent.

## Zoho test credential

No secret was read or copied. The audit records that a disposable Zoho client secret was shown in a local terminal and an AI session on 29 Nov 2026, and that git history did not contain the value. Cleanup, still required before any new Zoho trial:

1. In the Zoho API console, delete the "Threadflo Research (test)" client and the Self Client that used `ZohoBooks.fullaccess.all`.
2. Delete the matching Keychain items (seeding token and research client secret).
3. Clear shell history and terminal scrollback that may still hold the value.
4. Treat AI transcripts that saw the value as exposed. Deletion at Zoho is the remedy; the transcript cannot be unread.
5. Record completion on the trial note. Until that record exists, the release gate stays closed.

## Still open

Hosted ingress redaction (S-06), secret store choice (S-09), who may hold `sensitive` and `export` (S-04, D-10), and the nine routes above. Egress in the Connect compose keeps live mode disabled and does not list a provider.
