# 03 — Communication architecture, data model and provider interface

## What already exists (reused, not duplicated)

| Existing | Where | Used by the lab |
|---|---|---|
| Dormant WhatsApp Communications v1: Cloud API adapter, local test provider, signed webhook, outbox, supervised worker, consent, contacts | `lib/communications/*`, `055_communications.sql`, `scripts/communications-worker.ts` | Phone normalisation and masking (`phone.ts`). The Cloud adapter and webhook are the intended path for a real Meta provider. |
| Approved direction (10 Oct 2026): *Threadflo is an operations system, not a messaging platform*; share through the device share sheet; Communications removed from navigation, backend kept dormant | `docs/sharing/README.md` | The lab is founder-only and adds **no** merchant UI. A merchant-facing communication surface would need that decision revisited. |
| Operator gate | `lib/observability/access.ts` (`THREADFLO_OPERATOR_USER_IDS`) | Lab page gate |
| Supervised worker pattern | invoice / garment / communications workers | Recommended home for sync and ingestion |
| Threadflo Bridge | merchant desktop agent (`bridge-agent`, `/api/bridge/*`) | **Not used.** It is a print/ERP agent on merchant hardware, not a place to hold messaging sessions. |
| Brain | Google Drive (00–09), outside the repository | Proposed updates are in [06](06-risks-approvals-next.md); not applied. |

Why the lab doesn't run on the existing `comms_*` tables: v1 is shaped around the Cloud API and production outbound. A conversation is exactly one contact (`contact_id unique`), `provider` is limited to `whatsapp_cloud | local_test`, and there are no groups, participants, raw-event outcomes, attachments, revisions or sync state. The lab keeps its model in memory. If promoted, the plan is **an additive migration that extends `comms_*`** (sketch below), not a parallel schema.

## Layers

```
Providers (replaceable)                     declare capabilities; normalize() is pure
  simulated_linked_device │ simulated_cloud_api │ meta_cloud_api │ periskope      (real providers: read-only, used by the pilot, see ../pilot/README.md)
            │  raw payload (webhook or history page)
            ▼
Communication Engine  lib/communication-lab/engine.ts
  route by account → merchant (never by payload) → dedupe on provider event key →
  normalize → apply (messages, edits, deletes, statuses, reactions, connection state) →
  defer events whose message hasn't arrived → track sequence gaps → checkpoint history
            ▼
Canonical communication data  lib/communication-lab/types.ts
  accounts · identities · conversations (direct|group) · messages (+revisions) ·
  attachments · raw events (provenance + outcome)
            ▼
Interpretations (separate, never facts)  lib/communication-lab/intelligence.ts
  record-link suggestions · insights with evidence · proposed actions needing approval
            ▼
Operations / Intelligence / Brain / agents      read-only; no writes from messages
```

Nothing upstream depends on provider identifiers. `provider*` fields exist only for idempotency and provenance.

## Provider interface (`CommunicationProvider`)

| Concern | Method / field |
|---|---|
| Connection lifecycle | `connect`, `health`, `revoke`; `connection` events; `AccountState` = connected · degraded · disconnected · revoked (final) |
| Capability discovery | `capabilities()`: 21 keys, each supported · limited · unsupported · **unverified**, with a note |
| Conversations, participants, messages | Derived from normalized `message` events; group participants accumulate from senders and metadata |
| History | `fetchHistory(account, cursor)`: resumable pages; the engine saves the cursor only after a page is applied |
| Attachments | `fetchAttachment`: the engine checks declared type, size, extension and magic bytes |
| Deletion | `revoke` (provider side) plus `engine.deleteAccountData` (Threadflo side, returns counts for audit) |
| Outbound | **Absent** from the interface; `outbound_send` is declared unsupported. Adding it is a later, separately approved change. |

Providers never pretend: the simulated Cloud profile returns `null` for group events (cannot be expressed), and the lab reports that count.

## Canonical model

| Record | Key points |
|---|---|
| `CommAccount` | merchant, provider, state + reason, `purpose` (`synthetic` · `authorized_test_number`), **consent required for real numbers**, history cursor/complete, `historyIssue` (unreadable events at the last safe checkpoint) |
| `Identity` | **Per account and per provider** (provider identity ids are provider-local): the same person on two numbers, in two merchants, or seen through two providers is two identities. Provider phone and profile name are stored as reported, *not* as verified facts. |
| `Conversation` | direct or group, participants, `access` (enforced in Threadflo), `lastSequence` + `gaps` when the provider gives sequences, `providerKind` + `aliases` (chat ids from later providers, with the evidence), `possibleSameAs` (ambiguous earlier chats, unresolved) |
| `Message` | direction (`inbound` / `outbound_observed`), provider kind + provider id (unique only together), sent vs ingested time, body (text · media · unsupported), reply pointer, state (active · edited · deleted), **revisions** (original kept), delivery status (monotonic), reactions, `rawEventId` |
| `Attachment` | kind, mime, size, status (pending · stored · failed · blocked · discarded) + reason |
| `RawEvent` | every delivery, including duplicates and rejections, with outcome and size. Payload bodies are not kept in the lab. |
| `RecordLink` | identity → customer / supplier / employee / external worker, **suggested only**, confidence, basis |
| `Insight` | domain, kind, summary, evidence (message ids + excerpt), confidence, `epistemic` (claim · observation · discrepancy; current rules never emit `discrepancy` from a claim alone), `status: proposed`, optional action with `requiresApproval: true`, rule version |

### Edge cases and how they are handled

| Case | Handling (tested in [04](04-intelligence-and-reliability.md)) |
|---|---|
| Duplicate events | Unique `(account, provider kind, provider event key)`; the same message under two keys (webhook + history) is detected by `(account, provider kind, provider message id)`. Deferred updates, reply references and media refs use the same scope, and a replay keeps the provider it arrived from |
| Out-of-order | Edits, statuses and reactions for unknown messages are held and applied when the message arrives; display order uses sequence, falling back to sent time |
| Missing history | Gaps are recorded when sequences exist. Without sequences, completeness is **unknowable** and the capability says so. A history event that cannot be read keeps the account incomplete at the last safe checkpoint (`historyIssue`) until a retry applies it. |
| Provider switch | A direct chat under a new provider id joins the earlier conversation only when exactly one earlier direct chat on the **same account** has the same counterpart number. If several match, it stays separate and lists them in `possibleSameAs` for a person to resolve. Display names are never evidence. Messages are never matched across providers: two providers can share a chat while numbering its messages independently, so a reply quoting a message from the earlier provider stays unresolved. |
| When history is complete | `historyComplete` is set only by the **current** connection's own final page (`nextCursor: null`) with every event on it readable. A sync is bound to the connection that started it: if the provider is replaced, or access is revoked or deleted, while a fetch is in flight, its late page or error is discarded and does not touch messages, cursor, `historyIssue` or account health. `checkHealth` uses the same ownership check: a late health result or error from a replaced, revoked or deleted connection leaves the current state and reason alone. A switch resets the cursor, so the new connection fetches from its own start. Deliberate replay of an earlier provider's events still works through `ingest(…, origin)` |
| Revocation during media download | No fetch starts for a revoked account; a fetch that resolves after revocation is discarded, never stored |
| Revocation: local vs provider cleanup | `revoke` closes access **locally first**: the account is `revoked` before any provider is called, so ingestion (current or retained provider), history fetches and media downloads stop and in-flight results are discarded. It then asks every connection the account has used (current and retained) to revoke on its side, in parallel. `account.revocation` lists each one as `requested`, `succeeded` or `pending` (failed, with the error). State reason "Access revoked locally; provider cleanup pending" means Threadflo has stopped but at least one provider has not confirmed; "Access revoked; provider cleanup complete" means all confirmed. Calling `revoke` again retries only `pending` cleanups. Local access never reopens |
| Delayed sync | History and live events share one idempotent path |
| Edited / deleted | Revisions kept; deletion clears content but keeps that something existed; an edit after deletion is ignored |
| Unsupported types | Recorded as `unsupported` raw events; never faked into text |
| Disconnected / revoked | State machine; revoked is final and further events are rejected |
| Unknown participants | Identity is created with no link; insights treat the role as unknown with lower confidence |
| Conflicting identity | No name-based matching. A phone match is a *suggestion* (0.6); several records sharing a phone drop it to 0.3; never auto-confirmed |
| Several numbers per merchant | Separate accounts and identities, one merchant view |

### Persistent schema sketch (NOT applied; needs approval)

```sql
-- 1xx_communication_foundation.sql (draft) — additive to 055_communications.sql
alter table comms_connections drop constraint comms_connections_provider_check;
alter table comms_connections add constraint comms_connections_provider_check
  check (provider in ('whatsapp_cloud','local_test','periskope','simulated'));
alter table comms_connections add column purpose text not null default 'live'
  check (purpose in ('live','synthetic','authorized_test_number')),
  add column consent jsonb, add column history_cursor text, add column history_complete boolean not null default false;
alter table comms_conversations add column kind text not null default 'direct' check (kind in ('direct','group')),
  add column provider_conversation_id text, add column last_sequence bigint, add column gaps jsonb not null default '[]';
alter table comms_conversations alter column contact_id drop not null;  -- groups have no single contact
-- the unique(contact_id) stays valid for direct chats via a partial index
create table comms_participants (conversation_id uuid references comms_conversations on delete cascade,
  contact_id uuid references comms_contacts on delete cascade, role text, primary key (conversation_id, contact_id));
alter table comms_messages add column state text not null default 'active' check (state in ('active','edited','deleted')),
  add column revisions jsonb not null default '[]', add column reply_to_provider_id text, add column sender_contact_id uuid references comms_contacts,
  add column sequence bigint, add column raw_event_id uuid;
create table comms_raw_events (id uuid primary key, business_group_id uuid not null, connection_id uuid not null,
  provider_event_key text, via text, outcome text, detail text, payload_bytes int, received_at timestamptz default now(),
  unique (connection_id, provider_event_key));
create table comms_attachments (...);           -- storage path in a private bucket, status, reason
create table comms_insights (...);              -- evidence jsonb, epistemic, status 'proposed', rule version
-- RLS: business_group_id = current business for every table; insights and raw events operator/owner only.
```

## Privacy and security design

| Requirement | Design |
|---|---|
| Consent | `authorized_test_number` cannot be added without `consent {grantedBy, grantedAt, scope}`. Live merchant use needs informed consent text that is honest about scope (below). |
| Merchant isolation | The merchant comes from routing (the account the endpoint belongs to), never from the payload. Every query takes `merchantId`. Tested. |
| Role-based conversation access | Must be enforced **in Threadflo**: no provider limits what it reads. The `selective_conversation_access` capability is `unsupported` for both families. **Connecting a number grants access to every chat on it, including private ones.** Merchants must be told this before connecting. |
| Encryption | In transit: TLS everywhere. At rest: Supabase disk encryption; provider tokens in server env / Keychain, never in tables or logs. Linked-device session keys would need envelope encryption. This is one more reason not to hold them. |
| Attachments | Allow-list of types, 25 MB cap, executable extension and magic-byte checks, mismatch → `blocked`. Promotion needs a private bucket, signed short-lived URLs and malware scanning. |
| Retention | Not implemented in the lab (nothing persists). Proposed default: messages 12 months, media 90 days, raw-event metadata 30 days, configurable per merchant. |
| Revocation, export, deletion | Revocation tested. Deletion is complete for the account and returns counts for audit. Export = a canonical JSON dump (not built). |
| Audit | Raw-event outcomes are the ingestion audit trail; reviewer access logging is required when persisted. |
| Prompt injection | Messages are data. The rules never execute text; instruction-shaped text is flagged (`untrusted_instruction_text`) and produces **no** action (tested). Any future LLM step must pass message text as quoted data, have no tools that write, and produce only proposals. |
| External AI | None used. Sending message text to any external model requires founder approval and merchant consent. |
| Logs | The lab page masks phone numbers; the engine logs nothing; raw payloads are not stored. |

## Infrastructure placement

| Option | Verdict |
|---|---|
| Serverless request handlers | **Webhook receipt only** (verify signature, store raw event, return 200). Never hold persistent connections here. |
| Existing collectors / supervised worker (`communications:worker` pattern) | **Yes:** ingestion, history sync, attachment fetch, health checks, insight generation. |
| Threadflo Bridge | **No.** It runs on merchant desktops that are often offline. Putting a WhatsApp session there would spread credentials to the edge. |
| Dedicated containerized service | Only if a persistent-connection provider is ever authorized. Not recommended now. |
| Combination | Webhooks (serverless) → queue table → supervised worker. This is the recommendation. |
