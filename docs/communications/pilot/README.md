# Communication pilot: reading a founder's own WhatsApp

**Status (21 Dec 2026):** built and tested on synthetic data only. **Not deployed, migration not applied, no WhatsApp account connected.** Going live needs the founder steps below.

Read-only: Threadflo reads the chats an account's policy allows and sends nothing. There is no send code in the pilot; the only outbound calls are Periskope history GETs for allowed chats and the one-time Meta history request (`meta-request-history --confirm`).

## Decision this follows

21 Dec 2026, Maadhavan: Advik's number is a WhatsApp Business app number, so it uses the **official Meta route (Cloud API coexistence)**. **Periskope** is the general route for others.

This departs from report 06, which recommends against Periskope as the merchant path, and from proposed decision DEC-COMM-02. Risk R1 still applies to every Periskope number: its terms say numbers can be restricted or banned, with the risk on the customer. Record the decision in the Brain through the normal process. That has not been done here.

## How it works

```
Meta webhook ──┐ signature on raw bytes          Periskope webhook ──┐ x-periskope-signature
               ▼                                                      ▼
   route by phone_number_id                               route by org_phone
               └──────────────► normalise (provider) ◄────────────────┘
                                      │
                     chat policy filter (before anything is written)
                                      │ allowed chats only
                                      ▼
                    comms_pilot_events (normalised events, deduplicated)
                                      │ rebuilt on read
                                      ▼
          Communication Lab engine → outreach tracker → /internal/communication-pilot
```

| Piece | Where |
|---|---|
| Meta provider (messages, smb_message_echoes, history, account_update) | `lib/communication-lab/providers/meta-cloud.ts` |
| Periskope provider (message.* webhooks, history GET) | `lib/communication-lab/providers/periskope.ts` |
| Chat policy (allowlist / denylist, groups only when named) | `lib/communication-pilot/policy.ts` |
| Outreach tracker | `lib/communication-pilot/outreach.ts` |
| Storage | `lib/communication-pilot/store.ts`, `supabase/migrations/20261221120000_communication_pilot.sql` |
| Webhooks, history pull, rebuild | `lib/communication-pilot/service.ts`, `app/api/communications/webhooks/pilot-{meta,periskope}` |
| Page | `app/internal/communication-pilot/page.tsx` |
| Admin CLI | `scripts/communication-pilot.ts` (`npm run communication-pilot -- …`) |
| Tests | `scripts/communication-pilot-tests.ts` (`npm run test:communication-pilot`) |

### Chat policy

Both providers share **every** chat on the number. The filter decides what Threadflo keeps:
- `denylist`: every 1:1 chat except the listed numbers. Use this when the number is mostly for work and a few personal chats must stay out.
- `allowlist`: only the listed numbers.
- Groups are kept only when their chat id is listed. Meta never sends groups.

A chat the policy excludes leaves nothing behind: no text, message id or number. Only counts are logged. When `set-policy` excludes a chat that was already stored, it deletes that chat.

### Outreach statuses

Each 1:1 chat gets one of these statuses:

| Status | Rule (defaults) |
|---|---|
| Needs our reply | They wrote last, more than 24 hours ago |
| They wrote recently | They wrote last, within 24 hours |
| Follow-up due | We wrote last, no answer for 3+ days |
| Waiting for their reply | We wrote last, under 3 days ago |
| No response so far | 3+ messages from us, no reply ever, the last one 14+ days ago |

Each row shows who started the chat, the counts each way and the last message. Rows are marked "History incomplete" until Meta reports 100%. They are always marked for Periskope, which gives no completeness signal.

## Setting up Advik (Meta, official)

1. **Meta access, to confirm first.** Meta documents the onboarding of a WhatsApp Business **app** number ("coexistence") for **Solution Partners and Tech Providers**, through Embedded Signup. Threadflo must either become a Tech Provider (needs business verification) or onboard through a partner (BSP). Confirm the route before starting.
2. **Onboarding affects his phone.** Linked devices (WhatsApp Web/Desktop) are unlinked, and he can relink them afterwards, except WhatsApp for Windows and WearOS. He keeps using the Business app. Groups are not synced.
3. **Webhook.** Callback `https://<host>/api/communications/webhooks/pilot-meta`, with the verify token in `THREADFLO_PILOT_META_VERIFY_TOKEN`. Subscribe to `messages`, `smb_message_echoes`, `history` and `account_update`. `smb_app_state_sync` is accepted but not used.
4. **Apply the migration** (founder decision; production DB) and set the env vars below.
5. **Add his account.** Pick his personal numbers for the denylist with him.
   ```sh
   npm run communication-pilot -- add-account --provider meta --label "Advik outreach" \
     --routing-key <phone_number_id> --owner <Advik's user id> --viewers <Maadhavan's user id, if wanted> \
     --mode denylist --numbers <personal numbers> --consent-by "Advik" --scope "Read-only outreach tracking of Advik's business number"
   ```
6. **Within 24 hours of onboarding:** `npm run communication-pilot -- meta-request-history <account id> --confirm`. This runs once, and redoing it means offboarding first. It asks for contacts and up to 180 days of 1:1 history. If he declines on the phone, the page shows "history declined".
7. **Open the page** at `/internal/communication-pilot`, signed in as Advik.

## Setting up a personal number (Periskope)

For a co-founder's **personal** WhatsApp. Use an **allowlist that starts empty**: nothing is stored until he picks a contact.

1. **Know what connecting means.**
   - Periskope connects as a linked device and can see **every** chat on the phone, family included. Threadflo drops anything not tracked before storing it, but Periskope itself still receives everything.
   - Periskope's terms say a number can be restricted or banned, with the risk on the user. For a personal number that would mean losing his own WhatsApp.
   - He should agree to both before scanning the QR code.
2. **Set up Periskope.** Pro plan, connect the phone, then the webhook and env vars as in the next section.
3. **Add the account with no contacts:**
   ```sh
   npm run communication-pilot -- add-account --provider periskope --label "J outreach (personal number)" \
     --routing-key <his number, digits with country code> --owner <his user id> \
     --mode allowlist --consent-by "J" --scope "Read-only tracking of outreach contacts J chooses on his personal number"
   ```
4. **He picks contacts on `/internal/communication-pilot`.** He types a number and taps **Track**. Threadflo then:
   - adds the number to his allowlist;
   - reads that chat's past messages from Periskope, and requests no other chat;
   - keeps new messages from that contact as they arrive.

   **Stop tracking and delete** removes the contact and deletes everything stored from that chat. Only the account owner sees these controls. Other viewers see the tracker without them.

   The same from the command line: `track <account id> <number>` and `untrack <account id> <number>`.

## Setting up a Periskope number

1. A Periskope **Pro** plan is needed for the API and webhooks. Connect the phone in Periskope.
2. Webhook URL: `https://<host>/api/communications/webhooks/pilot-periskope`, events `message.created`, `message.updated`, `message.ack.updated` and `message.deleted`. Put the signing secret in `THREADFLO_PILOT_PERISKOPE_SIGNING_SECRET` and the API key in `THREADFLO_PILOT_PERISKOPE_API_KEY`.
3. `add-account --provider periskope --routing-key <the number's digits> …`.
4. History, allowlist only: `npm run communication-pilot -- periskope-history <account id>`. With a denylist, no history is pulled, so that Threadflo never requests chats it would then have to drop.

## Environment

| Variable | Purpose |
|---|---|
| `THREADFLO_COMMUNICATION_PILOT=1` | Turns on the page and both webhooks. Otherwise they return 404 |
| `THREADFLO_PILOT_META_APP_SECRET` | Verifies Meta signatures |
| `THREADFLO_PILOT_META_VERIFY_TOKEN` | Meta subscription challenge |
| `THREADFLO_PILOT_META_ACCESS_TOKEN` | Only for `meta-request-history` (CLI, run locally) |
| `THREADFLO_PILOT_PERISKOPE_SIGNING_SECRET` | Verifies Periskope signatures |
| `THREADFLO_PILOT_PERISKOPE_API_KEY` | History pull for allowed chats |

Storage uses the existing Communications adapter: the Supabase service role, or `THREADFLO_PRODUCTION_TEST_DATABASE_URL` locally.

## Access

- A user sees the page only if the flag is on and an account lists their user id in `viewer_user_ids`. They see only those accounts. The operator list is **not** used, so giving Advik access does not open other internal pages.
- Full numbers are shown to the account's owner. Other viewers see masked numbers.
- The tables are service-role only (RLS on, client roles revoked). This is tested.

## Privacy and retention

- People Advik writes to are not told that Threadflo reads the chat. Keep the policy narrow, and agree the consent and retention wording (report 06, item 6) before widening the pilot. India's DPDP Act applies to this personal data; get advice before using this with merchants.
- Media is not downloaded, only its type. No message text goes to any external AI.
- Retention is `retention_days` (default 365). `npm run communication-pilot -- purge` deletes older messages with their updates. It is not scheduled yet.
- `revoke` stops new events at once. `delete --confirm` removes the account and everything stored. Also disconnect on the provider side.
- `export <account id> <file>` writes a JSON file (chats, messages, outreach) for the later HQ upload. It contains message text: keep it private and out of git. **The HQ upload itself is not built**, and writing to HQ needs its own approval.

## Verified, and not

Verified, on synthetic data only:
- 28/28 pilot tests (including the personal-number tracking flow and owner-only controls), including the SQL against a disposable Postgres 16: constraints, deduplication, reading past 1,000 rows, forgetting a chat, retention purge, deletion, and the client-role refusal.
- 36/36 existing lab tests.
- `tsc` and eslint clean.
- Through `next dev`: the signed Meta webhook stored the allowed chat and dropped the excluded one, a bad signature got 401, the challenge echoed, and an anonymous visitor to the page was redirected to login.
- Page render with the sign-in stubbed in a test harness: the owner sees the tracker and the Track / Stop tracking controls, another viewer sees the tracker without the controls, and a user who isn't listed gets a 404. The Track and Stop buttons were not clicked through under a real sign-in; their logic is covered by the tests.

Not verified:
- Any real Meta or Periskope delivery.
- Coexistence onboarding.
- Periskope's undocumented ack/deleted payloads and reaction events.
- Real Hinglish chats.
- The page under a real signed-in session.
