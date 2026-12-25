# Mapping & Linking agent (first version, off)

Status: **design and synthetic tests only.** Nothing is wired into the app, and it has not run on real merchant data. The design was **not checked against the owner's Brain decisions** (the Brain is not reachable from the environment this was built in).

## Purpose

The agent prepares two human review queues. It decides nothing.

**(a) Shopify variant mapping suggestions.** It groups the owner's variant review into batches the owner can confirm. Each batch has one shared reason. Everything else is kept out of the batches with its specific reason.

**(b) Provider-to-native link candidates.** It ranks the candidate links built from unproven keys and explains each ranking, so a person can resolve them with `human.review@1`.

Code: `lib/agents/integrations/mapping-linking/` (`variant-batches.ts`, `link-candidates.ts`, `index.ts`, `cli.ts`). It sits under `lib/agents/` because it reads from two domains: `lib/integrations/shopify` and `lib/provider-normalizers`. No server or database module is imported. `variant-review.ts`, `reconciliation.ts` and `canonical/links.ts` are pure.

## (a) Variant batches

Input: `{ account, generatedAt, asOf, data: { observations, mappings, catalogue, events }, maxBatchSize?, staleAfterHours? }`. This is the `ReviewData` shape from `lib/integrations/shopify/variant-review.ts`, which the agent passes to the existing `buildReview`.

Rules:

- Only `ready` items are batched. These are the items where design, colour, size and SKU all agree on one colourway (`options_and_sku_agree`). Batches are grouped by shared reason and Threadflo design, then split at `maxBatchSize` (default 20). The reason reads "Same SKU and same option values (design, colour, size) on both sides".
- Each batch item has the same `variant`, `product`, `fingerprint` and `revision` that `bulkConfirmItems` would send, so the existing `changed_since_shown` / `decided_elsewhere` guards still apply (tested to be equal).
- `check` items (fewer signals) are offered **one at a time**, as `variant-review.ts` specifies, and never batched.
- `ambiguous`, `mismatch`, `changed` and `deleted` items are **never proposed for confirmation**. Each is listed under `held` with its section, a sentence on why, and its reason codes with `REASON_TEXT` wording. A `changed` item whose fresh signals all agree is still held.
- Agent-level guard: if two open suggestions point at the same colourway, both are held. A shop allows one Shopify variant per colourway.
- Abstains, with no batches, when the snapshot is older than `staleAfterHours` (default 24), when it is dated in the future or has no valid time, or when the catalogue is empty.
- Shopify stock counts only after confirmation (`authoritativeMappings`). The agent confirms nothing.

## (b) Link candidates

Input: `{ businessId, generatedAt, asOf, links: EntityLink[], subjects: Record<identityId, SubjectSummary> }`. `EntityLink` is from `lib/canonical/links.ts`, as returned by `reconcile()` in `lib/provider-normalizers/reconciliation.ts`. `SubjectSummary` holds the provider, account, object type, external id, amount (minor units, as a string), currency, occurredAt, an opaque customer token, the capture stage and the claimed keys.

Rules:

- Open candidates (`status: "candidate"`) are grouped by subject, relation and rule. Rules come from `RULES`. `razorpay.notes.shopify_order_id@1` and `shiprocket.channel_order_id@1` have `semanticsEstablished: false` (C9 in `docs/architecture/provider-normalizers/10-remaining-work.md`).
- Evidence for each candidate: **exact key** (the claim names the target id; which shop that id belongs to is not established), **amount** (equal; partial, where a payment is less than the order or a shipment differs; or mismatch, where a payment exceeds the order), **date window** (payment 1 day before to 30 days after the order; shipment 0 to 30 days after) and **customer** (the same opaque token). Each result has an explanation.
- Strength is one of `strong`, `supporting`, `weak` or `contradicted`. Candidates are ranked and the ranking is explained. Amount, date and customer only **order and explain** candidates. They never make a link: `06-reconciliation-scenarios.md` says amount and time are never inputs to a rule.
- A subject with more than one candidate is `ambiguous_competing_matches`, however far apart the ranks are. The same applies when a person already verified a different target for that subject.
- Other statuses: `awaiting_human_review`, `contradicted_needs_investigation` and `insufficient_evidence` (an endpoint summary is missing). A payment that is not captured is flagged `payment_<stage>_not_cash`.
- Links already resolved by a person (`human_review`, verified or rejected) are counted, not reopened. Links from another business are ignored, with a caveat. A stale snapshot is caveated.
- Every case keeps `linkStatus: "candidate"` and `resolveWith: "human.review@1"`. Nothing is auto-confirmed.

## Outputs

Cases and batches carry stable fingerprints (batch id, case fingerprint) and a revision. The same input gives identical output. Changed evidence, such as a resynced fingerprint or a corrected amount, gives a new batch id or revision. `authorizedActions` is always `[]`.

## What it never does

It does not confirm, reject or remap a variant. It does not verify, reject or supersede a link. It does not write records or touch stock or money allocations. It does not call Shopify, Razorpay or Shiprocket, and it sends nothing. Product titles and ids are data: an instruction in a title or id changes nothing (tested).

## Activation

Off. No route, worker, UI or env flag exists. To use it, the owner would need to approve where the batches appear. The existing Shopify review screen is itself behind `THREADFLO_SHOPIFY_VARIANT_REVIEW=1`. Confirmations would still go through `decide_channel_variant_mappings` with the owner's tap. For links, the owner would need to approve a human-review surface that records `human.review@1` decisions. That surface does not exist yet. An adapter that builds `SubjectSummary` from projected `NormalizedRecord`s is also needed, and is not written.

## Limitations, not verified

- Synthetic fixtures only. They have not been run against a real Shopify catalogue or real provider records.
- The `SubjectSummary` builder (projection → summary) is not implemented. The tests use hand-written summaries. A customer token must be an opaque, consistent hash, and producing one is outside this agent.
- Date windows are explanatory defaults, not owner-approved values.
- Owners and admins can both confirm today (see the variant-confirmation README). This agent does not check who is viewing.

## Reproduce

```sh
npm run test:agents:mapping-linking
node --import tsx lib/agents/integrations/mapping-linking/cli.ts fixtures/agents/mapping-linking/snapshot.json
```

Fixture (synthetic): `fixtures/agents/mapping-linking/snapshot.json`.
