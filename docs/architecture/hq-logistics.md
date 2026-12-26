# HQ Logistics

Founders' decision, 21 December 2026. Logistics is the founder HQ's fourth place, beside Today, Map and Work. It holds the housekeeping that keeps Threadflo running: which accounts exist, who owns each one, who else can sign in, where its login lives, what it costs and when it renews; other running costs; the names of the HQ's own settings; the Macs; people to call; documents (links, and since 25 December 2026 the files HQ stores, [hq-files.md](hq-files.md)); house rules.

**The page (v2, 25 December 2026; frame `113 · Logistics · v2`):** one column and one thing at a time, in four tabs. **Logins**: every account, who can sign in and where its login lives, with a tag only when something needs a look (a short list on a phone). Owner, 2FA and the rest are in the account's own panel. **Expenses**: one table of every subscription (`subscriptions`): what it costs, who pays and when it renews, the next to renew first, with the monthly total under it. **Setup**: the names of HQ's settings, the Macs and a link to Connections. **Company papers**: the people who keep the company running (accountant, bank, lawyer), documents and the house rules. These are not sales contacts: people the founders reach out to belong in HQ Sales when it is built. Above the tabs, one line says how many things need a look and opens to the list. A link that names a section (`#logistics-money`) opens its tab (`tabOf`). The filters over the accounts appear from thirteen accounts on.

Earlier design: Figma page **13 · Threadflo HQ · One HQ (source of truth)**, frames `80 · Logistics` (node 158:102), `81 · Logistics · Add or edit an account` (159:102) and `82 · Logistics · Empty state` (159:382).

## Rules

1. **HQ never stores a secret.** "Where the login lives" takes only an `https` link or the vault item's name ("1Password · Threadflo vault"). Every free-text field passes the same screen (`looksSecret` in `lib/living-map/hq-logistics-view.ts`) in the page while the founder types and again on the server before anything is written. Anything that looks like a password, key or token is refused with: "This looks like a password. Put it in the vault and link it here." The field is masked while it looks like one. Submitted values are never logged; a refusal is logged by its code only.
2. **HQ works out every status itself.** Founders never mark a status by hand.
3. **Every founder can edit everything.** Each row records who last edited it and when. An edit or delete made on an older copy is refused (`entry_changed`), so one founder never silently overwrites the other.
4. **Deleting hides.** The row stays in the database with who deleted it.

## The secret screen

`looksSecret(text)` refuses:

- everything HQ's existing screens refuse (`containsPrivateMaterial` and `looksPrivate`: private paths, `sk-`, JWTs, `ghp_`/`github_pat_`, AWS `AKIA`, Slack `xox?-`, private key blocks); the tests check that nothing those refuse gets through here;
- more key shapes: Stripe-style `sk_live_`/`rk_`/`pk_`, Google `AIza`, GitLab, npm, Hugging Face, Supabase `sb_secret_`, AWS `ASIA`, and labelled secrets (`password: …`, `api_key=…`, `PIN: 1234`);
- one word that mixes upper case, lower case and digits (from 8 characters with a symbol, from 10 without);
- a long run of letters and digits (20 or more, with both) whose entropy is at least 3.3 bits a character (hex and base64 keys);
- a link with a login in it (`https://user:pass@…`), a query parameter named like a token, key, secret, password, signature, code or session, or a long key after `#` (1Password share links).

Ordinary text passes: names, prices, dates, e-mail addresses, GSTINs, 1Password item links and Google Drive links.

## Status, computed

| Tag | When |
| --- | --- |
| Missing from vault | No vault link or vault item name is recorded. HQ cannot see inside the vault and is never given access to it, so this only means "nothing is recorded here". |
| Owner only | Nobody besides the owner has access. |
| Renewal soon | The renewal date is within 30 days, or has passed. |
| OK | None of the above. |

One tag is shown, in that order. The filters and "Needs a look" use all of them. "Needs a look" also lists required settings that are missing.

## Money

Founders enter an amount, a currency (INR or USD), every month or year, and who pays (shared or a founder) on an account or as a separate cost (a founder's own subscription, a domain). HQ computes:

- what each costs a month: a monthly amount as entered; a yearly amount divided by twelve and rounded to a whole rupee or dollar;
- a total per payer (Shared tools, then each founder), and a monthly total, kept per currency ("$256 + ₹364"). HQ does not convert between currencies: it has no exchange rate it can trust.
- "Coming up": renewals in the next 60 days, soonest first.

Amounts are stored as `numeric(12,2)` and read back as text, so no float touches them.

## Keys & settings

Computed by HQ from its own runtime, `settingsStatus` in `lib/living-map/hq-logistics-settings.ts`. HQ reads only whether each setting is present in `process.env` and in the shape the code expects: never the value, a length, a prefix or a hash. HQ holds no Vercel token and asks Vercel nothing, so it cannot see the Production environment or other projects. The design's "Set in Production by mistake" is therefore not shown.

| Group | Settings |
| --- | --- |
| Sign-in | `THREADFLO_HOSTED_HQ`, `SATVASEEKR_APP_ENV`, `THREADFLO_HQ_SUPABASE_REF`, `NEXT_PUBLIC_SUPABASE_URL` (must match the ref), `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `THREADFLO_ENGINEERING_ORIGIN`, `THREADFLO_OPERATOR_USER_IDS`, `THREADFLO_ENGINEERING_FOUNDER_IDS`; optional `THREADFLO_HQ_ALLOW_SINGLE_FACTOR`, `THREADFLO_HQ_INTEGRATION_PILOT` |
| Database | `THREADFLO_HQ_DATABASE_URL`; optional `THREADFLO_HQ_DATABASE_CA`, `THREADFLO_HQ_SOURCE_SHA` |
| Mac queue | `THREADFLO_HQ_WORKER_TOKEN_SECRET` |
| Notifications | `THREADFLO_HQ_PUSH_PUBLIC_KEY`, `THREADFLO_HQ_PUSH_PRIVATE_KEY`; optional `THREADFLO_HQ_PUSH_SUBJECT` |
| Slack | `THREADFLO_HQ_SLACK_BOT_TOKEN`, `THREADFLO_HQ_SLACK_SIGNING_SECRET`, `THREADFLO_HQ_SLACK_CHANNEL_ID`, `THREADFLO_HQ_SLACK_TEAM_ID` |
| Slack notes and AI | `THREADFLO_HQ_SLACK_FOUNDERS`; optional `THREADFLO_HQ_SLACK_MODEL`, `AI_GATEWAY_API_KEY`, `VERCEL_OIDC_TOKEN` (also counted when Vercel passes it as the `x-vercel-oidc-token` header) |
| Files | `THREADFLO_HQ_FILES_URL`, `THREADFLO_HQ_FILES_KEY`; optional `THREADFLO_HQ_FILES_BUCKET` ([hq-files.md](hq-files.md)) |
| ChatGPT | `THREADFLO_HQ_CHATGPT_CLIENT_ID`, `THREADFLO_HQ_CHATGPT_OWNER_ID`, `THREADFLO_HQ_CHATGPT_CALLBACK`; optional `THREADFLO_HQ_CHATGPT_READER`, `THREADFLO_HQ_CHATGPT_HOME` (reader deployment only) |

Status: **Set** (present and well formed), **Missing** (required and absent, or present but malformed: "Not in the right shape"), **Optional, not set**. Sign-in, Database and Mac queue settings are required. A feature group's settings (Notifications, Slack, Slack notes, Files, ChatGPT) become required once any of that group is set; Slack notes also once Slack is. A missing one says: "Add it in Vercel → threadflo-hq → Environment Variables with Preview ticked (not Production)." Optional settings nobody set are folded under "N optional settings not set".

The other `THREADFLO_ENGINEERING_*` settings (state directory, Docker, images, delivery) belong to the local Mac tools, not to the hosted HQ, and are not listed.

## Devices

The Macs enrolled in the Mac queue, from the founder API's existing read (no new query). "Macs →" opens Work's Macs page. Without the Mac queue it says "The Mac queue isn't set up on this HQ yet."

## Connected chats

Moved to [Connections](hq-connections.md). Logistics links there.

## Storage

`supabase/hq/007_logistics.sql`, additive and safe to run again; 001–006 are unchanged. Tables in `threadflo_hq`: `logistics_accounts`, `logistics_costs`, `logistics_contacts`, `logistics_documents` (links, `https`), `logistics_rules`. Documents are no longer links only: files HQ stores are in `threadflo_hq.files` (migration 018) and a private bucket, and appear in the same Documents list ([hq-files.md](hq-files.md)). 007 itself is unchanged. Each has `created_by`, `updated_by`, `updated_at`, `deleted_by`, `deleted_at`. Grants follow 004–006: RLS on, everything revoked from `public`, `anon`, `authenticated` and `service_role`; `threadflo_hq_writer` can select, insert and update the editable columns only (never `id`, `created_by`, `created_at`) and cannot delete. Take a manual backup before applying (Supabase Free has no scheduled backups).

**Before 007 is applied** the page shows the empty state with "Logistics isn't set up on this HQ yet: its database is missing the Logistics tables (migration 007)", its buttons are disabled, and Keys & settings and Devices work. HQ checks `to_regclass` first, so no query fails and nothing reaches the database log. When the database cannot be reached at all, the same page says so and Keys & settings still show.

## API

`/api/internal/hq-worker/logistics`, founders only, on the hosted HQ only (anyone else gets 404), allowed through `middleware.ts` like the founder API.

- `GET` returns `{ state: "ready" | "unstored" | "unavailable", people, today, accounts, costs, contacts, documents, rules, settings }`. `people` are the founders' labels from `THREADFLO_HQ_SLACK_FOUNDERS`, else `mady` and `advik`. `today` is the date in India.
- `POST { action: "save", kind, fields }` adds; with `id` and `since` (the `updatedAt` shown) it edits. `POST { action: "delete", kind, id, since }` hides. `kind` is `account`, `cost`, `contact`, `document` or `rule`. Same-origin JSON, at most 16 KiB. Refusals: `invalid_command` and `private_text` (400), `unknown_entry` (404), `entry_changed` (409), `logistics_unstored` (503).

Field limits: service 80, what it's for 160, where the login lives 300, 2FA 60, plan 60, notes 400, cost name 80, cost note 160, contact name 80, role 80, details 240, document title 120, details 160, link 500, rule 240; at most ten people with access; amounts below ten million with two decimals.

## Page

`?area=logistics` (`logisticsUrl` in `journey-model.ts`), briefcase icon, the fourth link in the top bar on every page. The page reads the API once when it opens and again on the workspace's 60-second refresh, like Work. Code: `app/internal/control-room/map/logistics.tsx`, `logistics-files.tsx` (Documents: links and stored files) and `logistics.module.css`, on top of `overview.module.css` and `hq-work.module.css`.

Differences from the frames: no "Example data" tag (the page shows only real data); no AI Gateway credit line (HQ cannot read the balance without a Vercel token); no converted "about ₹22,400" total (no exchange rate); no "Set in Production by mistake" (HQ cannot see Production); the cost field is split into amount, currency, every and paid by; optional settings are folded away.

## Tests

- `scripts/hq-logistics-tests.ts` in `test:atlas`: the secret screen, strict reading of every field, computed statuses, monthly totals, settings without values, and founder-only access to the API.
- `scripts/hq-worker-tests.ts` (`test:hq-worker`, real Postgres): before 007 nothing fails, 007 twice, grants, add, edit, stale edit refused, secrets refused, soft delete.
