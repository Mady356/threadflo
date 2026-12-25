# 06 — Risk register, founder approvals, recommendation

## Risk register

| # | Risk | Likelihood | Impact | Mitigation / status |
|---|---|---|---|---|
| R1 | **Unofficial connectors breach WhatsApp terms**; numbers restricted or banned, including during read-only use | High | Merchant loses their business number | Not building one. No evasion research. Periskope carries the same risk and puts it on the customer (its §20). |
| R2 | Evaluating Periskope breaches its §5 "effort to compete" clause | High if we trial without permission | Legal / termination | Written permission first (questions in [01](01-periskope-feasibility.md)) |
| R3 | No authorized path to **existing groups** | Certain (today) | Production-group intelligence unavailable | Use 1:1 coexistence and the existing share flow; ask Meta; revisit if the Groups API widens |
| R4 | Coexistence history is partial (6 months, once, 24 h window; media 14 days) | Certain | Missing history | Tell merchants; mark completeness as limited; never imply a full archive |
| R5 | **Connecting a number exposes every chat**, including private ones; no provider-side selective access | Certain | Privacy / trust | Consent text says this plainly; Threadflo-side access control; per-conversation exclusion before ingestion when persisted |
| R6 | Messages treated as facts (e.g. "30 dispatched" → stock) | Medium | Wrong operational records | Statements are `claim`s (a dispatch report is never a discrepancy on its own); actions need approval; tests assert no writes |
| R7 | Prompt injection via incoming messages | Medium | Agent misuse | No text execution; instruction flagging; any LLM gets read-only proposals only |
| R8 | Malicious attachments | Medium | Compromise | Allow-list, magic bytes, size cap; add malware scanning before persistence |
| R9 | Phone-based identity mismatch (shared or family phones) | Medium | Wrong linking | Suggestions only; reduced confidence on multi-match; never by name |
| R10 | Webhook loss / reorder (Periskope retries undocumented) | Medium | Gaps | Idempotent engine, deferred events, history resync; gaps invisible without sequences |
| R11 | Conflict with the approved "not a messaging platform" decision (10 Oct 2026) | — | Scope drift | Lab stays founder-only; any merchant surface needs that decision revisited |
| R12 | Meta policy / pricing changes (INR billing from 1 Jan 2027; Embedded Signup v2/v3 deprecated) | Medium | Rework / cost | Read-only use costs nothing today; track the changelog |
| R13 | External AI processing of private messages | — | Privacy | Not done; needs approval and consent |
| R14 | Synthetic success mistaken for production readiness | Medium | Bad decision | Every report and test output says so |

## Founder approvals required before any live step

1. **Direction.** Confirm that communication intelligence is worth pursuing despite the 10 Oct 2026 decision, and in what form (founder-only research vs future merchant feature).
2. **Periskope contact.** Approve sending the questions in [01](01-periskope-feasibility.md). Do not trial until Periskope's written permission arrives.
3. **Meta path.** Approve applying for **Tech Provider** status and building Embedded Signup v4 coexistence onboarding. Requires a Meta business account decision (who owns it).
4. **Test number.** Provide a dedicated, non-critical WhatsApp Business app number (not personal, not a live merchant number), and who may message it.
5. **Environment.** A non-production environment for a live experiment: the disposable Supabase project or a local stack, plus applying a reviewed version of the schema sketch in [03](03-architecture.md).
6. **Consent and retention.** Wording of the consent notice and the default retention (12 months messages / 90 days media proposed).
7. **External AI.** Whether any model may see test-conversation text, and which.
8. **Brain.** Approval of the proposed Brain entries below through the normal Brain process. They were not written: the Brain lives in Google Drive and is not editable from here.

## Recommendation for the next phase

1. **Don't build or run an unofficial connector, and don't adopt Periskope as the merchant path.** It costs ~$35/number/month, shifts ban risk to the merchant, and its terms restrict competitive evaluation.
2. **Pursue the authorized path:** Meta Cloud API + **Coexistence**, read-only, on one dedicated test number. Reuse the dormant `lib/communications` Cloud adapter, webhook and worker; add a `meta_cloud_api` provider implementing `CommunicationProvider`; extend `comms_*` with the additive migration.
3. **Measure, then decide.** Over 2–4 weeks: sync completeness against the phone, latency, disconnects, storage per number, and founder-judged usefulness of insights on authorized test conversations.
4. **Keep groups out of scope** until Meta offers an authorized path; route production coordination through 1:1 chats or the existing share flow.
5. **Optional:** contact Periskope only if a partnership or temporary integration is genuinely on the table, with permission in writing.

## Proposed Brain entries (not applied)

- **DEC-COMM-01 (proposed):** Communication providers are replaceable behind `CommunicationProvider`; Threadflo never depends on provider ids or schemas.
- **DEC-COMM-02 (proposed):** Threadflo will not build, run or recommend unofficial WhatsApp clients (Baileys, whatsapp-web.js and similar) or evasion of WhatsApp controls. **Not adopted for founders' own numbers** (Maadhavan, 22 Dec 2026): HQ has its own read-only connector for those ([hq-whatsapp-mac](../../../hq-whatsapp-mac/README.md)). Still proposed for merchants, and evasion stays ruled out.
- **DEC-COMM-03 (proposed):** A message is a claim. Communication never writes operational records; insights are proposals with evidence and need approval.
- **DEC-COMM-04 (proposed):** Connecting a number grants access to all its chats. Consent must say so; access limits are enforced inside Threadflo.
- **FINDING (proposed):** No authorized API reads existing WhatsApp groups (Dec 2026).

## Success criteria: answers

| Question | Answer |
|---|---|
| Can Threadflo ingest and normalise independently of a provider? | **Yes, in simulation.** Two different wire formats produce identical canonical records (test 16). |
| Can we connect communication to operational records? | **Yes, as evidence-backed suggestions** (phone-matched links, PO and job claims set beside records). Never as automatic merges or writes. |
| Genuinely useful intelligence? | **Plausibly.** The high-value outputs come from joining claims to records. Unproven on real language; needs authorized data. |
| Replace a provider without rebuilding? | **Yes** (test 16, including a swap under a live account). |
| What does Periskope offer that is hard to reproduce? | Running linked-device sessions for any number, existing groups, and absorbing protocol churn. All of it rests on an unauthorized method. |
| What can we realistically build? | The engine, model, intelligence and an official Cloud/Coexistence provider (1:1 chats, 6 months of history, no groups). |
| What risks remain? | R1, R3, R4, R5 (structural); R6–R10 (managed in design). |
| Approximate cost per connected business? | Official path, read-only: storage-bound, low single-digit USD/month (extrapolated). Periskope: ~$35/number/month plus seats. |
| Worth further investment? | **Yes, for a small, authorized, measured pilot** (step 2–3 above). No, for an unofficial connector or a Periskope dependency. |
