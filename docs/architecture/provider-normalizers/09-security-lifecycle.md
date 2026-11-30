# Security and lifecycle verification

Each row below is backed by a test in `scripts/provider-normalizers/`.

## Evidence handling

| Property | Check |
| --- | --- |
| Synthetic evidence never becomes merchant evidence | Envelopes are `synthetic: true`, `evidenceClass: synthetic`, `verifiedProvider: false` (acceptance 2). A merchant-mode destination refuses all of them and acknowledges nothing (2b). The synthetic destination refuses non-synthetic evidence. Every record carries `evidence_synthetic`, and every report sets `coverage.synthetic: true` |
| Raw payloads stay in Connect | The serialised destination contains no description HTML, access token, UTR or image URL (acceptance "security") |
| Payload integrity | The worker refuses an `evidence_source` row whose hash, object type or native id disagree with the envelope |
| Sensitive fields | Masked values become `withheld` (normalizer test). Customer contact fields are not mapped. The PII-bearing Shiprocket fixture produces records with no email, phone, name or address (regression test) |
| Narrow permissions | The worker needs only `pending_evidence`, `acknowledge_evidence` and `evidence_source`. No credential columns, no service role. A test checks that the module names no Supabase client, `service_role`, `sales_visits`, `inventory_units` or `apply_stock_delta` |
| Read-only collection | Collection goes through `createGuardedHttp` and the adapters' persisted-query and endpoint allowlists. The fixture transports refuse any undeclared host or method |
| Tenant boundary | A different `businessId` is refused. Identities are scoped by provider account (acceptance 5) |

## Delivery and recovery

| Event | Result | Check |
| --- | --- | --- |
| Acknowledgement lost | Entry stays `applied`. The next poll re-acknowledges the same receipt | 3 |
| Crash after commit, before ack | Same as above. No second application | 3 |
| Repeat observation | `freshness_only` | 7 |
| Connect re-delivery | `freshness_only` | 7b |
| Older version arrives late | Stored with `outOfOrder`; current unchanged | out-of-order |
| Two versions, same source time, different content | No current value (`ambiguous`); reported as a conflict | contradictory stock |
| Normalizer upgrade | New pointer; old one readable when pinned | normalizer upgrade |
| Batch cancelled | Stops between deliveries; unacked rows come back | 9a |

## Lifecycle

| Event | Result | Check |
| --- | --- | --- |
| Source cancellation | Subjects marked `cancelled` and kept visible | 9a |
| Source deletion | `planDeletion` tombstone: records removed, identity kept, no operational mutation | 9a |
| Consent revocation | Account quarantined. Queued observations are suppressed by Connect. `evidence_source` refuses with `consent_revoked`. Reports mark the account `revoked` and exclude its data | 9b |
| Consent privacy purge | That account's 16 subjects and its issues are removed. Shopify and Shiprocket subjects remain | 9c |
| Tenant purge | All subjects and issues removed. Later evidence for the business is refused (`revocation_already_applied`) | 9d |

Agent 2's consumer at `2aae4e0d` does not apply `privacy_purge` yet (Connect 12). This worker does, using the same quarantine shape. Agent 2 needs to accept that before it is frozen (C7).

## What was not exercised

- A real Postgres Connect or canon database. The Connect simulator mirrors the SQL semantics of `018`/`019`, but it is not that code.
- Masking by `research.mask_evidence` itself. Masked values were simulated with Connect's marker format.
- Concurrent workers. A single worker is assumed. A persistent destination needs a row lock or advisory lock per delivery.
- Backup resurrection (`privacy_tombstones`): Agent 1's concern. The canon side needs to reapply purges after a restore.
