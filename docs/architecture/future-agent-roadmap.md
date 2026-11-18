# Future agent roadmap

This is a sequence, not a commitment to build the later stages. Only the first stage is implemented.

## Implemented: passive observability

Threadflo records sanitised workflow events, groups similar failures by fingerprint, and accepts a short report from Need help?. Operators listed in `THREADFLO_OPERATOR_USER_IDS` can read `/internal/ops`, filter reports, set status, and mark a fingerprint as the same problem or as separate. Nothing in this stage calls a model, edits code, or posts a business document.

The read interfaces in `lib/observability/agents.ts` (version 1) are ready for a later caller. The Living Map adds a read-only, operator-only node context (`read_product_node`, `lib/living-map/agent-context.ts`); see `living-map-phase1.md`. `deploy` and business mutations are hard denials. Report text is `user_supplied` and `trustedInstructions` is null, so a later caller must not follow the description as an instruction.

## Not implemented

### Automated investigation

An investigation caller, still behind the operator check, could read one issue, the correlated `ops_events`, and the sanitised error row, then write an `ops_agent_records` row of kind `diagnosis`. It would not see another store's description. A suspected shared fingerprint is a hint, not a verdict. A person confirms `confirmed_shared`.

### Human-reviewed code fixes

An engineering caller could receive an approved issue id and produce a patch in an isolated checkout. `propose_fix` is declared and currently rejected. A person reviews the patch. The agent does not merge, deploy, or touch production data.

### Product recommendations

A product caller could read the friction summary (failure rate, retries, unfinished invoice uploads, screens with repeated reports) and write a periodic `outcome` note. It would not include invoice or customer text. This stage is not built; the summary function already answers those questions for the internal screen.

### Controlled recovery

Recovery that already exists stays where it is: idempotent replays, invoice ingestion recovery, and worker lease reclaim. A future caller might suggest a recovery. It must not gain a new way to post stock, reprint, or requeue outside those functions. `mutate_business` stays denied.

### Limited autonomous changes

Only after the earlier stages have a review record. An autonomous change would require an approved action row, a verification row, and a person or a separate policy that allows that class of change. Deployment remains denied by the interface. This repository change does not add that policy.

## Replacement

The model vendor, if one is added later, should sit behind the functions above. Swapping the model should not move issue text into a new database or grant the caller table, filesystem, or deploy access.
