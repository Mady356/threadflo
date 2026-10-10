# Communications (WhatsApp) — v1 runbook

> People keep using WhatsApp. Threadflo organises those messages around the
> records they're about. WhatsApp is the conversation; Threadflo is the source
> of truth.

**Status:** implemented and tested locally against the real Production
service, with a fake Graph API and a local test provider. **Not deployed. No
real WhatsApp message has been sent.** See [Live pilot](#live-pilot).

## What works (Phase 1)

1. A job issue is recorded in Production → one message intent → the worker
   gets job details (approved template outside the 24-hour window, plain text
   inside it). If the rate isn't agreed the message says so.
2. The worker replies "10 pieces ready" (or "10 ready", "10 ready for pickup",
   "All remaining ready", or taps a button) → Threadflo finds the business by
   the receiving number, the worker by their verified mapping, then the job
   from Production's own quantities → stores a **readiness declaration** →
   the shop sees it in More → Communications and on the job → the worker gets
   an acknowledgment that does not claim anything was received.
3. Ambiguity is asked about, never guessed: several open jobs → "Which job?"
   (buttons/list); already reported 10 and says "10 ready" again → "total or
   more?"; more than is with them → refused with the real number.
4. The shop records the actual receipt in Production (unchanged workflow). Only
   after it is committed, the worker gets exactly what Production recorded:
   received, accepted, held for checking, remaining.

Messages never create stock movements, receipts, acceptances, payments or
accounting records. Tests check this.

## Architecture

```
Production commit ──► production_job_events (existing, keyed by operation id)
        │ post-commit hand-off (never fails the commit)      ▲ catch-up sweep
        ▼                                                    │
  projectProductionEvent ──► comms_outbox (dedupe key) ──► worker ──► provider ──► WhatsApp
                                                              ▲                       │
  Meta webhook ──► signature check (raw bytes) ──► comms_webhook_receipts (dedupe) ──┘
                                                     │ worker
                                                     ▼
            contact (tenant by receiving number) → message → interpretation → declaration
```

| Piece | Where |
|---|---|
| Schema, atomic claims, inbox query | `supabase/migrations/055_communications.sql` |
| Storage adapter (local Postgres pool or Supabase service role) | `lib/communications/db.ts` |
| Policy, enqueue, contacts, audit | `lib/communications/core.ts` |
| Production adapter (events in, quantities read) | `lib/communications/production.ts`, `hooks.ts` |
| Inbound interpretation, declarations | `lib/communications/inbound.ts`, `parse.ts` |
| Outbox, retries, status callbacks, webhook storage | `lib/communications/delivery.ts` |
| Provider interface; Cloud API; local test provider | `lib/communications/providers/*` |
| Screens and Production touchpoints | `components/communications/*`, `app/more/communications/*` |
| APIs | `app/api/communications/*` |
| Supervised worker | `scripts/communications-worker.ts` |
| Module extension points | `lib/communications/modules.ts` |

### Key rules

- **Tenant routing** uses the receiving number's `phone_number_id` → `comms_connections` → business. A sender's phone is looked up only inside that business. The same worker in two shops is two separate contacts.
- **Contacts** map a WhatsApp identity (phone and/or BSUID `user_id`) to an existing `external_parties` row. A phone match is only a *suggestion*; job details are used once the shop verifies the link. Names are never used for matching.
- **Consent** is recorded per contact (who, how, when). Business-initiated messages need `opted_in`; replies need an open 24-hour window. STOP/START keywords are honoured.
- **Delivery state** (queued, accepted for delivery, sent, delivered, read, failed, outcome uncertain, not sent) is separate from the shop's **Mark seen**.
- **Uncertain sends** (timeout after submission, worker crash mid-send) are never retried automatically. A later status callback carrying our `biz_opaque_callback_data` reconciles them; otherwise a person chooses "Send again".
- **Idempotency:** webhook events are unique on `<provider>:<phone_number_id>:msg|status:<wamid>[:status]`; messages on `(connection, wamid)`; declarations on the source message; outbox on a dedupe key per business event; receipt fulfilment once per Production event.

## Production touchpoints

- Production home: "WhatsApp · N need action" chip.
- Job row: "Ramesh reported 10 pieces ready".
- Issued job: a WhatsApp panel (report, Mark seen, notification status, Send now/again, Open conversation).
- Fixed on this branch: `productionJobDetail` called `.filter(UUID.test)` (unbound), which made `/api/production/jobs/[id]` return 503 for jobs with inputs. This is also on `main`.

## Running locally

```bash
npm run dev:comms            # private Postgres + seeded fictional shop + worker + app
npm run dev:comms -- --reset # start again from the seed
```
Open the printed `/api/dev/local-session?token=…` link. In a conversation, "Local test provider: reply as this contact" sends a simulated message through the same ingestion path as real webhooks.

## Tests

```bash
npm run test:communications   # A–G + consent/linking/seen/parser against real Postgres + Production
```
Uses a private cluster under `.threadflo-local/` (git-ignored). Business A uses the real Cloud adapter against a fake Graph API; business B the local provider. Mocked-provider tests only — no real Cloud API test has been run.

## Configuration

Server-only environment variables (see `.env.example`): `WHATSAPP_CLOUD_PHONE_NUMBER_ID`, `WHATSAPP_CLOUD_WABA_ID`, `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_CLOUD_BUSINESS_GROUP_ID`, `WHATSAPP_CLOUD_MODE` (`meta_test`|`live`), `WHATSAPP_GRAPH_API_VERSION` (default `v24.0`, the latest the WhatsApp changelog referenced in October 2026).

Webhook URL: `https://app.threadflo.in/api/communications/webhooks/whatsapp` (subscribe the app to the `messages` field).

Worker: run `npm run communications:worker` as a supervised service with the same environment as the app (like the invoice/garment workers). The web app also runs a pass after requests via `after()`, but the supervised worker is what guarantees progress and the Production catch-up sweep.

## Live pilot

Not done — each step needs your approval for the target environment:

1. Apply `055_communications.sql` to staging (it is additive and replay-safe).
2. In Meta for Developers: create/choose the app, add WhatsApp, use the **test number** first, add your own phone as a test recipient.
3. Set the environment variables above on staging; set `WHATSAPP_CLOUD_BUSINESS_GROUP_ID` to the staging business.
4. Configure the webhook (URL above, verify token) and subscribe to `messages`.
5. Submit the two templates shown on the Automations screen (`threadflo_job_issued`, `threadflo_receipt_recorded`, Utility, English, 5 variables) and wait for approval. Threadflo does not submit templates.
6. Run the worker. In Communications → WhatsApp setup → "Connect this number"; refresh templates; turn on automations.
7. Connect yourself as a test worker (Contacts → Connect, record consent), issue a test job, reply from your phone, record a receipt.
8. Only then consider a real shop number. Existing-number coexistence and new-number registration (Embedded Signup v4; v2 is deprecated on 15 Oct 2026) are a later milestone and are not implemented.

Pricing note: since 1 Oct 2026 Meta bills service-window messages and in-window utility templates; the settings screen shows monthly counts and the billing categories WhatsApp reports.

## Adding a Purchase or Sales trigger

1. Add the module's events to `lib/communications/modules.ts` and the rule key to the `comms_automation_rules.rule_key` check (new migration).
2. Write an adapter like `production.ts`: after the module's own commit, call `enqueue()` with a dedupe key derived from the committed event id and a `{ kind: "auto", rule, body, params }` spec built from `copy.ts`.
3. If replies can mean something (e.g. "invoice attached"), add a deterministic interpretation and a declaration kind; never create or post the module's records from a message.
4. Add the rule to `RULES` in `service.ts` so it appears on the Automations screen once it works.

The provider, webhook, inbox, outbox, contacts, consent and audit are reused unchanged.

## Not in v1

Purchase/Sales/delivery/payment messages, reminders, Hindi or other languages (copy is centralised in `copy.ts`), voice notes and media interpretation, AI interpretation, broadcast/marketing, onboarding numbers from the UI.
