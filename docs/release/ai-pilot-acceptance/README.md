# Threadflo AI pilot acceptance

**Decision on 6 December 2026.** Keep ordinary capture available. Offer the existing source-backed reports as a limited, supervised capability after staging and role checks. Hold invoice OCR, advanced recognition, similarity and live Ask for their own gates. This is a capability decision at the reviewed source. Merchant pilot authorization and deployment are separate decisions.

- Reviewed source `621489132bd0aa7e1841e19a71ccb6779d9ecf2c` at `origin/codex/threadflo-pilot-rc`. The local branch of the same name pointed at older `197ecc42d35f79d8d11883e69de6a6c3d6869413`.
- Evaluation branch `codex/threadflo-ai-pilot-acceptance`. This package records baseline evidence and the targeted fixes on that branch.
- Local test matrix used Node 22.22.0, lockfile dependencies, PostgreSQL 17.11, Next 15.5.29 and Chromium. The Intelligence database applied 209 source migrations with local auth/storage scaffolding and a vector stand-in. Browser and database fixtures used fictional records. The worker used a local filesystem source store and a separate loopback database.
- Provider billable requests and spend were both **zero**. Live extraction accuracy, live Ask quality and real design-matching accuracy remain unmeasured. The isolated hosted target, credentials, spending cap and dataset still require authorization.
- Scope was checked against the Brain purchase, engineering, integrated pilot and decisions records. Purchase review and explicit financial confirmation, the separation between visual similarity and design/product identity, and the evaluation-only consent boundary apply. [Threadflo Brain entry point](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit)

## Day-one capability states

| Capability | Recommendation | Runtime controls and admission evidence |
|---|---|---|
| Ordinary product photo capture | Keep available | Existing upload and attach flows, independent of the worker. Require a signed-in staging upload, reopen and byte-hash comparison on a representative phone before merchant use. |
| Invoice OCR | Off for merchants | Leave `THREADFLO_STAGING_INVOICE_PROVIDER` unset and the shared provider key empty in the pilot environment. Source upload and manual entry stay available. Open only an isolated synthetic evaluation lane after approval. |
| Advanced recognition | Hold | Leave `THREADFLO_GUIDED_CAPTURE=0`, keep optional shadow category configuration unset and leave model worker consumption out of the merchant deployment. Expose the actual saved/waiting/partial state if a request already exists. Require a current staging heartbeat, verified pins, partial recovery and accuracy evidence. |
| Product similarity | Hold | Keep `THREADFLO_MOTIF_GALLERY=0`, `THREADFLO_MOTIF_IDENTITIES=0`, `THREADFLO_MOTIF_COMMERCE=0`, `THREADFLO_MOTIF_ATTRIBUTE_PROMOTION=0`, `THREADFLO_VISION_EVALUATION=0` and `THREADFLO_JEV_EXPERIMENT=0`. Keep the existing review and identity boundaries. |
| Existing Intelligence reports | Conditional for supervised use | Use structured Reports/Explore with the verified date, branch and source definitions. Confirm the signed-in branch/role and an empty-provider report flow on staging. Label sales as gross issued and balances as supported customer receivables. |
| Live language-model answers | Off | Leave `OPENAI_API_KEY` empty in the pilot deployment. The deterministic planner is confined to the local test adapter. Keep `THREADFLO_EXPERIMENTAL_INTELLIGENCE=0` and `NEXT_PUBLIC_THREADFLO_EXPERIMENTAL_INTELLIGENCE=0` for the separate evaluation/training controls. |

Purchase, Sales and Masters must remain usable when a model or provider is unavailable. The flag table describes a separate pilot deployment. Review its environment before changing settings on any shared deployment.

## Evidence

- [Invoice fixtures, results and live acceptance protocol](invoice.md) and the [independent answer key](invoice-gold.json).
- [Worker execution, readiness and visual accuracy limits](worker-and-vision.md).
- [Intelligence question and answer verification](intelligence.md).
- [Staging configuration, authorization and cost](staging.md).

## Verification

TypeScript passed. Scoped ESLint reported zero errors and four existing VoucherForm warnings. The evidence pages retain the worker retry failure and browser coverage limits.

## Targeted repairs

- The durable invoice reader has an opt-in staging-only key with no shared-key fallback in that mode. It uses the standard tier and cannot turn on live Ask. Credential rejection, a provider outage, a timeout and invalid extraction shape have distinct worker outcomes.
- Invoice review keeps unavailable numeric fields blank and preserves explicit zeros. The compact contract keeps an unknown reverse-charge flag, an absent supplier code and an unknown unit unknown. A goods line with “freight” in its description stays a goods line. Historical OCR payloads retain their legacy mappings.
- The Intelligence browser test now uses the fixed October fixture period for the category ambiguity check. The received/posted records, report calculations and existing approval controls have no new features.
