# WhatsApp outreach in HQ

**Status (21 Dec 2026).** Tested on synthetic data only. Founders' decision, 21 Dec 2026:
- It runs in **HQ** (hq.threadflo.in) and stores chats in **HQ's own database** (`threadflo_hq` schema), never in merchant data.
- HQ shows **outreach status only**: who needs a reply and whose follow-up is due. No message text goes to any model.
- **Advik** is first. He uses his **personal** number through **Periskope**.

Read-only: Threadflo reads the chats an account allows and sends nothing. There is no send code. The only outbound calls are:
- Periskope history GETs, for tracked chats only;
- the one-time Meta history request (`meta-request-history --confirm`).

## Decisions this follows

21 Dec 2026, Maadhavan:
- Founders' own numbers use **Periskope** (linked device). A WhatsApp Business app number can use the official Meta route (Cloud API coexistence).
- The digest lives in HQ, with outreach status only.

The Periskope choice departs from report 06 and from proposed decision DEC-COMM-02, and risk R1 applies: Periskope's terms say a number can be restricted or banned, with the risk on the user. Record this in the Brain through the normal process; that has not been done here.

## How it works

```
Periskope webhook ─┐ x-periskope-signature          Meta webhook ─┐ X-Hub-Signature-256 (raw bytes)
                   ▼                                               ▼
  /api/internal/hq-whatsapp/periskope              /api/internal/hq-whatsapp/meta     (hq.threadflo.in only)
                   └──► route by the number ──► normalise ──► chat policy (before anything is written)
                                                                  │ allowed chats only
                                                                  ▼
                                          threadflo_hq.whatsapp_events (deduplicated)
                                     │                                         │
            per-chat "who wrote when" (no text)                  rebuilt on read (lab engine)
                                     ▼                                         ▼
               HQ Today: Needs attention                    /internal/communication-pilot (HQ)
```

| Piece | Where |
|---|---|
| Providers (read-only) | `lib/communication-lab/providers/periskope.ts`, `meta-cloud.ts` |
| Chat policy (allowlist / denylist, names, groups only when named) | `lib/communication-pilot/policy.ts` |
| Outreach rules, shared by the page and Today | `lib/communication-pilot/outreach.ts` (`classify`) |
| HQ storage | `lib/communication-pilot/store.ts` (`SqlPilotStore`), `supabase/hq/009_whatsapp.sql` |
| Webhooks, tracking, Today digest | `lib/communication-pilot/service.ts`, `app/api/internal/hq-whatsapp/*` |
| Today rows | `lib/living-map/hq-today.ts` (kind `whatsapp`), founder API `GET /api/internal/hq-worker/founder` |
| Page | `app/internal/communication-pilot/page.tsx` (HQ host, founders only) |
| Admin CLI | `scripts/communication-pilot.ts` |
| Tests | `npm run test:communication-pilot` |

### Which chats are stored

Both providers share **every** chat on the number. The account's policy decides what HQ keeps:
- `allowlist`: only tracked numbers. **Use this for a personal number, starting empty.**
- `denylist`: every 1:1 chat except the listed numbers.
- Groups are kept only when their chat id is listed.

A chat the policy excludes leaves nothing behind: no text, message id or number, only counts in the delivery log. **Stop tracking and delete** removes the contact and everything stored from that chat.

### HQ Today

The founder API adds `whatsapp` for the accounts that list the reading founder as a viewer. Each row says who wrote when; there is no text and no chat id. Today shows:

| Row | Shows when | Clears when | Action |
|---|---|---|---|
| Reply to *contact* (amber) | They wrote last, more than 24 hours ago | Anyone on that number replies | Open chats |
| Follow up with *contact* | We wrote last, no answer for 3+ days | They reply, or we stop tracking them | Open chats |

The rows sit after Slack questions and before Logistics. A contact the owner has not named shows as a masked number. A founder who isn't the number's owner sees "not your number".

## Setting up Advik (Periskope, personal number)

1. **He agrees to two things first.**
   - Periskope sees every chat on his phone. HQ stores only the contacts he tracks.
   - Periskope is unofficial, and his number could be restricted or banned, with the risk on him.
2. **Periskope.** Pro plan, which is needed for the API and webhooks. He connects his phone by scanning the QR code under WhatsApp → Linked devices.
   - Webhook URL: `https://hq.threadflo.in/api/internal/hq-whatsapp/periskope`
   - Events: `message.created`, `message.updated`, `message.ack.updated`, `message.deleted`
3. **HQ settings** in Vercel, project `threadflo-hq`, **Preview** environment:
   - `THREADFLO_HQ_WHATSAPP=1`
   - `THREADFLO_HQ_WHATSAPP_PERISKOPE_SIGNING_SECRET`
   - `THREADFLO_HQ_WHATSAPP_PERISKOPE_API_KEY`
4. **His account**, with no contacts tracked:
   ```sh
   THREADFLO_HQ_ADMIN_DATABASE_URL=… npm run communication-pilot -- add-account --provider periskope \
     --label "Advik outreach" --routing-key <his number, digits> --owner <his HQ user id> \
     --mode allowlist --consent-by "Advik" --scope "Read-only tracking of outreach contacts Advik chooses on his personal number"
   ```
   Add `--viewers <Mady's HQ user id>` only if Advik wants Mady to see his chats and his rows on Today.
5. **He tracks contacts** on `https://hq.threadflo.in/internal/communication-pilot`. He enters the number and, optionally, a name, then taps **Track**. HQ reads that chat's past messages and keeps new ones.

## Meta route (a WhatsApp Business app number)

Coexistence onboarding is for Meta **Tech Providers / Solution Partners**, or goes through a partner. Onboarding unlinks the number's linked devices, which can be relinked afterwards.
- Webhook: `https://hq.threadflo.in/api/internal/hq-whatsapp/meta`, fields `messages`, `smb_message_echoes`, `history`, `account_update`.
- Settings: `THREADFLO_HQ_WHATSAPP_META_APP_SECRET`, `THREADFLO_HQ_WHATSAPP_META_VERIFY_TOKEN`.
- Within 24 hours of onboarding, run `meta-request-history <id> --confirm` with `THREADFLO_HQ_WHATSAPP_META_ACCESS_TOKEN`. It runs once.

## Access and privacy

- Founders only, on the HQ host. A founder sees only accounts that list them. Only the owner chooses which chats are read and sees full numbers.
- The tables are readable only by HQ's writer role (RLS on). `anon`, `authenticated` and `service_role` are refused, which is tested. The writer can change an account's policy and state, but not its owner or number.
- The people Advik writes to are not told. Keep tracking narrow, and agree the consent and retention wording (report 06, item 6) before widening the pilot. India's DPDP Act applies; get advice before using this with merchants.
- Media is not downloaded, and no message text goes to any model.
- Retention is `retention_days` (default 365). `purge` is not scheduled yet.
- `revoke` stops new events. `delete --confirm` removes everything. Also disconnect on the provider side.
- `export` writes chats to a local JSON file. Keep it private and out of git.

## Verified, and not

Verified, synthetic only:
- `npm run test:communication-pilot` 30/30, including the HQ SQL on Postgres 16, run as `threadflo_hq_writer`.
- `npm run test:communication-lab` 36/36.
- HQ's `test:atlas` (153), `hosted-hq-tests` (3) and `test:hq-worker` (14).
- `tsc` and eslint clean.

Not verified:
- A real Periskope or Meta delivery.
- The HQ page and Today under a real founder session.
- Periskope's undocumented ack/deleted payloads.
- Real Hinglish chats.
