# Privacy and governance

Canon stores the least this architecture needs. Original payloads stay in Connect, where Agent 1 already masks declared sensitive paths.

## What each use actually needs

| Use | Kept in canon | Left in Connect |
| --- | --- | --- |
| Matching records | Scoped external ids, order refs, AWB, payment ids, variant ids | Names, emails, phones, addresses |
| Reconciling payments | Minor-unit amounts, currency, basis, status, settlement id, UTR only when a reconciliation rule needs it | Card, VPA, bank account, raw notes |
| Customer behaviour | Tenant party key, order count, dates | The contact value the key was built from |
| Logistics performance | Shipment status, courier, zone or pincode bucket, event times | Recipient contact |
| Product performance | Variant identity, SKU as a merchant code, quantities, money | Customer identity, except the party key when the metric is repeat purchase |

A party key is `HMAC-SHA256(tenantKey, "tf-party:v1" || kind || normalized value)`, prefixed `tf1.`. The tenant key is at least 32 bytes and is held by Connect. The same email under two tenant keys does not match. The digest does not contain the email. Phone input must already be E.164; a bare national number is rejected rather than guessed. Email input must already be trimmed and lowercased.

This is not a global unsalted hash. It cannot be joined across merchants. The default is no cross-merchant pooling and no model training on merchant data. Any later aggregate program needs its own authorization, a privacy review, and a provider-policy review. This contract does not grant that.

## Classifications

`FIELD_CLASSES` in `lib/canonical/privacy.ts`:

| Class | Examples | Canon |
| --- | --- | --- |
| `identifier` | External id, party key | Stored |
| `commercial` | Minor-unit amounts, SKU | Stored |
| `sensitive` | Email, phone, address | Party key or withheld |
| `withheld_by_default` | Payment instrument | Not projected |

Field-level provenance stays on the normalized record in Connect: source path, normalizer version, and whether the value was withheld. Canon cites the source version.

## Access, consent, retention, deletion

| Control | Rule |
| --- | --- |
| Access | `canon` enables row level security, revokes `anon` and `authenticated`, and grants the service role. A projection function still filters `business_id`. RLS is not a substitute for that filter in a service-role process |
| Consent | Projection refuses `revoked` and `absent`. Agent 1 enforces consent before delivery. Both checks stay |
| Retention | The audit’s D-08 proposal (pilot plus 90 days, unless extended) is a founder decision. This contract does not invent a shorter or longer period |
| Deletion | `planDeletion` tombstones the canon subject and sets originals to `propagate_to_connect`. A plan that lists an operational mutation is rejected by `deletion_requests_operational_mutations_check` |
| Historical audit | Superseded identities, rejected links and old policy rows remain so a past metric can be explained. They are not a reason to keep a raw contact value |
| Derived data | Intelligence results cite evidence ids. When the evidence is tombstoned, the result is tombstoned. It is not recalculated into a friendlier number |

Agent 1 owns enforcement on the original store: sealing, worker fences, and the actual delete. This layer owns the promise that canon does not become a second, less-protected copy of the profile.
