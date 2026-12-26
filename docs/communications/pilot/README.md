# WhatsApp outreach in HQ

**Status (21 Dec 2026).** Tested on synthetic data only. Founders' decision, 21 Dec 2026:
- It runs in **HQ** (hq.threadflo.in) and stores chats in **HQ's own database** (`threadflo_hq` schema), never in merchant data.
- HQ shows **outreach status only**: who needs a reply and whose follow-up is due. No message text goes to any model.
- **Advik** is first. He uses his **personal** number through HQ's own connector on his Mac (22 Dec 2026).

Read-only: Threadflo reads the chats an account allows and sends nothing. There is no send code. The only outbound calls are:
- Periskope history GETs, for tracked chats only;
- the one-time Meta history request (`meta-request-history --confirm`).

## Decisions this follows

21 Dec 2026, Maadhavan:
- Founders' own numbers used **Periskope** (linked device); replaced on 22 Dec 2026 by HQ's own connector. A WhatsApp Business app number can use the official Meta route (Cloud API coexistence).
- The digest lives in HQ, with outreach status only.

Both choices depart from report 06 and from proposed decision DEC-COMM-02 (no unofficial WhatsApp clients), and risk R1 applies: WhatsApp can restrict or ban the number, with the risk on its owner. Record this in the Brain through the normal process; that has not been done here.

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
               HQ Sales: Waiting for a reply                /internal/communication-pilot (HQ)
```

| Piece | Where |
|---|---|
| Providers (read-only) | `lib/communication-lab/providers/periskope.ts`, `meta-cloud.ts` |
| Chat policy (allowlist / denylist, names, groups only when named) | `lib/communication-pilot/policy.ts` |
| Outreach rules, shared by the page and Sales | `lib/communication-pilot/outreach.ts` (`classify`) |
| HQ storage | `lib/communication-pilot/store.ts` (`SqlPilotStore`), `supabase/hq/009_whatsapp.sql` |
| Webhooks, tracking, the rows for Sales | `lib/communication-pilot/service.ts`, `app/api/internal/hq-whatsapp/*` |
| Rows on Sales | `lib/living-map/hq-today.ts` (kind `whatsapp`), founder API `GET /api/internal/hq-worker/founder` |
| Page | `app/internal/communication-pilot/` (HQ host, founders only), inside HQ's own shell. Design: Figma page 13, frames `97 · WhatsApp outreach` (176:962, phone 176:1641, small states 177:962, group chat 182:1237), `98 · Set up` (176:1228), `99 · Stopped` (176:1385) |
| Choosing people and groups | `hq-whatsapp-mac/picker.mjs` and `picker.html`, served on the owner's Mac. Frames `103` (182:962) and `104 · Choose on your Mac` (182:1061, done 182:1142) |
| Admin CLI | `scripts/communication-pilot.ts` |
| Tests | `npm run test:communication-pilot` |

### Which chats are stored

Both providers share **every** chat on the number. The account's policy decides what HQ keeps:
- `allowlist`: only tracked numbers. **Use this for a personal number, starting empty.**
- `denylist`: every 1:1 chat except the listed numbers.
- Groups are kept only when their chat id is listed. On a founder's Mac the owner ticks each one; HQ allows at most 30.

**Groups** (founders' decision, 23 Dec 2026: small work groups, messages stored). HQ gets each message with the member's name and a code, never their number; an @number in the text becomes a name. A group needs the founder only when someone mentions or replies to them and they have not written since (a day), or when they wrote last and nobody answered for 3 days. Other talk is never flagged. People in a group have not agreed to this themselves, so pick work groups only and tell them.

A chat the policy excludes leaves nothing behind: no text, message id or number, only counts in the delivery log. **Stop tracking**, then **Stop and delete**, removes the contact and everything stored from that chat.

### HQ Sales

The founder API adds `whatsapp` for the accounts that list the reading founder as a viewer. Each row says who wrote when; there is no text and no chat id. Since 26 December 2026 these rows are on Sales, on top of its WhatsApp tab, and counted beside Sales ([hq-sales.md](../../architecture/hq-sales.md)); they were on Today before. Sales shows:

| Row | Shows when | Clears when | Action |
|---|---|---|---|
| Reply to *contact* (amber) | They wrote last, more than 24 hours ago | Anyone on that number replies | Open chats |
| Follow up with *contact* | We wrote last, no answer for 3+ days | They reply, or we stop tracking them | Open chats |

A stopped connection comes first, then replies, oldest wait first, then follow-ups. A contact the owner has not named shows as a masked number. A founder who isn't the number's owner sees "not your number".

## Setting up Advik (his own Mac, personal number)

Founders' decision, 22 Dec 2026: HQ's own connector ([hq-whatsapp-mac](../../../hq-whatsapp-mac/README.md)) instead of Periskope, for founders' own numbers only. Reasons: no monthly fee, his untracked chats stay on his Mac instead of going to another company, and section 5 of Periskope's terms bars using it "as part of any effort to compete with us". The ban risk is his and is broadly the same.

1. Apply `supabase/hq/009_whatsapp.sql`, `010_whatsapp_connector.sql`, then `015_whatsapp_groups.sql`, to HQ's database. Without 015 people can be chosen but groups are refused.
2. Create his account with `provider_kind = 'linked_device'` and an empty allowlist (`add-account --provider mac --mode allowlist`). The database refuses anything but an allowlist without groups for this kind.
3. Set `THREADFLO_HQ_WHATSAPP=1` in Vercel (project `threadflo-hq`, **Preview**) and redeploy. No other setting is needed.
4. He tracks his contacts in HQ, creates a connection key there, and runs setup on his Mac.

How it works: Mac (drops untracked chats) > `/api/internal/hq-whatsapp/connector` (key for one account, stored as a hash) > the same chat policy, storage and rows on Sales as below. Message ids are scoped by chat and sender, so one contact cannot edit or delete another's message.

## Periskope (not in use)

The code still supports it. Get Periskope's written permission before any trial or signup. Webhook `https://hq.threadflo.in/api/internal/hq-whatsapp/periskope`, events `message.created`, `message.updated`, `message.ack.updated`, `message.deleted`; settings `THREADFLO_HQ_WHATSAPP_PERISKOPE_SIGNING_SECRET` and `THREADFLO_HQ_WHATSAPP_PERISKOPE_API_KEY`.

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
- `npm run test:communication-pilot` 40/40, and `npm test` in `hq-whatsapp-mac` 25/25, including the HQ SQL on Postgres 16, run as `threadflo_hq_writer`.
- `npm run test:communication-lab` 36/36.
- The page in Chromium with made-up data: connected, set up, stopped, phone width, a viewer who is not the owner, a stranger (404), and track, create key, stop and delete.
- HQ's `test:atlas` (153), `hosted-hq-tests` (3) and `test:hq-worker` (14).
- `tsc` and eslint clean.

Not verified:
- Groups and the chat list with a real linked phone: what WhatsApp sends for them, and how far back.
- A real Periskope or Meta delivery.
- The HQ page and Sales under a real founder session.
- Periskope's undocumented ack/deleted payloads.
- Real Hinglish chats.
