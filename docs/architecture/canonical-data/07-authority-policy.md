# Authority policy

Implementation: `resolveAuthority` in `lib/canonical/authority.ts`. Storage: `canon.authority_policies`. There is no precedence column.

Authority is not a property of a provider. The default, when no primary policy matches, is `unknown`. Unknown information may be displayed with its provenance. It cannot support a consequential write.

## Separated concepts

| Concept | Question it answers | Where it lives |
| --- | --- | --- |
| Provider capability | Can this API return or accept this object? | Adapter manifest |
| Permission to access | Did the merchant grant this credential? | Connect connection |
| Merchant consent | May Threadflo keep and use the data? | Agent 1 consent record |
| Source authority | Which source may support this decision? | `canon.authority_policies` |
| Evidence confidence | How was a link justified? | The link’s method and confidence |
| Freshness | How old is the authoritative observation? | `max_age` against `observedAt` |
| Completeness | Did the source return a partial, summary or detail record? | The normalized record |
| Permission to write | May this process mutate an operational ledger or a provider? | `permits_consequential_write`, default false, plus the adoption gate |

A single trusted-source flag would collapse these. This schema does not have one.

## Nine authority kinds

`record_creation`, `identity`, `field_value`, `state_transition`, `mutation`, `financial`, `inventory`, `derived_metric`, `conflict_resolution`.

A policy also has a role:

| Role | Effect |
| --- | --- |
| `primary` | Participates in resolution |
| `approved_fallback` | Used only when the primary target is disconnected, stale, or missing its value. The status is `approved_fallback`, never `resolved` |
| `display_only` | Returned by `displayCandidates`. Ignored by resolution. Cannot authorize a write |

## Selectors

A policy may constrain any of: capability, entity kind, field, operation, location, product or variant, channel, quantity kind. A null selector matches any query value. A set selector matches only that value. A policy does not match a query that omits a selector the policy set.

Specificity is the count of non-null selectors. There is no integer that can outrank a more specific policy.

## Resolution

At time T, for one business and one authority kind:

1. Keep primary policies whose effective window contains T and that are not yet revoked. `effective_to` and `revoked_at` are exclusive.
2. If none match, the status is `unknown`.
3. Keep the matches with the highest specificity.
4. If those matches name different targets, the status is `ambiguous`, the target is null, and no write is allowed. The resolver does not pick one.
5. A target of `unknown` or `competing` stays that status.
6. A provider-account target whose account is disconnected, revoked, or absent is `disconnected`. Less specific primary policies are not promoted.
7. If the account is active and `valuePresent` is false, the status is `missing_authoritative_data`.
8. If the observation is older than `maxAgeMs`, the status is `stale`.
9. Otherwise the status is `resolved`.
10. For `disconnected`, `missing_authoritative_data` and `stale`, an `approved_fallback` may apply, using the same specificity rule among fallbacks. If those fallbacks disagree, there is no fallback.

A consequential write is allowed only when the status is `resolved` or `approved_fallback`, every contributing policy has `permits_consequential_write`, and the target is a provider account, Threadflo, or a person. `display_only` never flips a disconnected Shopify policy over to Tally.

Instants must be UTC `Z`. Any other timestamp throws, so a local time cannot accidentally match a window.

## Worked example

Policies:

- Shopify is primary for inventory, quantity kind `available_to_sell`, writes enabled.
- Tally is primary for inventory with no quantity kind, writes enabled.
- Shopify’s account is disconnected.

A query for `available_to_sell` matches both. Shopify is more specific. The result is `disconnected`. Tally’s 100 units are not promoted to authority. A `display_only` policy may still show Tally. An `approved_fallback` to `manual` is a different status and can allow a write only when that fallback itself permits it.

The same moment can hold:

| Observation | Kind | Comparable with the others? |
| --- | --- | --- |
| Shopify available 95 | `available_to_sell` | No |
| Tally closing 100 | `accounting` | No |
| Warehouse count 98 | `physical` | No |
| A second warehouse count 97 | `physical` | Yes. Status `conflict`. No winner |

`compareQuantityObservations` groups by business, variant, location, kind, unit and scale. Shopify `on_hand` maps to `recorded`, not `physical`, because it is Shopify’s number. Names the mapper does not know stay unmapped and are not compared.

## Historical policy

February uses the policy effective until 1 March. 1 March uses the next policy, because the earlier `effective_to` is exclusive. Overlapping policies of equal specificity that name different targets resolve as `ambiguous` for that instant. Metrics store the policy ids they used. A revoked policy still applies to instants before `revoked_at`.

## What blocks a write

`unknown`, `ambiguous`, `competing`, `disconnected`, `stale`, `missing_authoritative_data`, and a resolved policy that does not permit the write. An explicitly approved fallback is the only automatic substitute, and it is labelled as a fallback.
