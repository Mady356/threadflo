# HQ and Slack

The founders talk in one Slack channel. HQ does two things with it:

1. **HQ posts to the channel.** The queue's notices — a plan to approve, an approved plan waiting on a Mac, a result, verdict or report ready, a job stopped, out of tokens — also appear in the channel as one short message with a link that opens the job in HQ.
2. **HQ reads the channel as context.** What people write there is kept in the HQ database and shown in HQ next to what it mentions: a map item, a queue job, or an **Unfiled** list on Today that a founder files by hand.

**Display only.** Nothing written in Slack can approve, queue, cancel or run anything in HQ, and no Slack text is put into a plan, a prompt, a packet or a job. HQ shows the messages to founders and does nothing else with them. The screens say so. Agents may read these messages as context in a later change; this one does not.

This builds on the queue and its notifications ([hq-shared-worker.md](hq-shared-worker.md), "Notifications") and on One HQ ([hq-one-hq.md](hq-one-hq.md)).

## What HQ posts

The same four moments as the browser notifications, decided by the same code (`noticeFrom`), with the same once-only claim:

| Notice | Message in the channel |
| --- | --- |
| A plan waits for approval | **Plan to approve** (Judge plan / Check plan) · job title · Open in HQ |
| An approved plan waits on a Mac | **Confirm on a Mac** · job title · Open in HQ |
| A job finished | **Result ready** (Verdict ready / Report ready) · job title · Open in HQ |
| A job stopped | **Job stopped**, or **Out of tokens · job stopped** · job title · Open in HQ |

- The text is a fixed title and the job's title, screened exactly as a push notification is (`workerJobTitle`, then `containsPrivateMaterial`): a title that looks like a path or a key becomes "An HQ job". No Mac name, prompt, plan, file path, code or key.
- Everyone in the channel sees a post, so a handoff's title is posted only when every founder can read that job (session membership, as in HQ). Otherwise the post says "An HQ job" and the link still works for those who can open it. Judge jobs and read-only checks are read by every founder and are always named.
- **Sent once.** The post shares the `worker_notices` row with the browser notifications (migration 004): whoever inserts the row sends to the browsers *and* posts to Slack; a retried request or a second server does neither again. If the server stops between the row and the post, the post is lost; the count in HQ still shows the job.
- **Never in the way of the queue.** The post happens after the Mac or founder has its answer (`after()`), gives up after four seconds, and any Slack failure is logged by its class and dropped.
- "Open in HQ" is a plain link, not a Slack button, so Slack never calls HQ back when it is clicked (no interactivity endpoint exists).
- HQ remembers the timestamp of each of its posts (`slack_posts`), so a reply in the thread of a post is filed under that job.

Code: `slackNotice` and `deliverNotice` in `lib/living-map/hq-notify.ts`; `announce` in `lib/living-map/hq-worker-http.ts`.

## What HQ reads

Slack sends every message in the channel to `POST https://hq.threadflo.in/api/internal/hq-slack/events` (Events API, `message.channels`). The route:

1. Exists only on the hosted HQ host (`THREADFLO_ENGINEERING_ORIGIN`) and only when all four settings below are present; elsewhere it answers 404. The middleware lets this one path through without a founder session, by POST, on the HQ host only.
2. Verifies Slack's signature before reading the body: HMAC-SHA256 of `v0:{X-Slack-Request-Timestamp}:{raw body}` with the signing secret, compared in constant time with `X-Slack-Signature`. A request whose timestamp is more than five minutes away is refused (401), so a recorded request cannot be replayed later. Bodies over 64 KiB are refused.
3. Answers Slack's `url_verification` challenge.
4. Keeps only `event_callback` → `message` events for the configured workspace (`team_id`) and the configured channel, `channel_type` `channel`, written by a person: no `bot_id`, `bot_profile`, `app_id` or `bot_message`, so HQ's own posts are never read back. A message with files is kept as text with "Had files"; HQ never fetches the files. A `message_changed` event that carries Slack's `edited` mark (a person's edit, not a reply count or link preview) replaces the words of a message HQ already has ("edited"); where it is filed does not change. Joins, topic changes, deletions, thread broadcasts, reactions, direct messages, other channels and other workspaces are ignored.
5. Is idempotent: the event id is recorded in `slack_events` in the same transaction as the message, so a retry from Slack (it retries when it thinks it missed an answer) changes nothing. The message's `(channel, ts)` is unique as well.
6. Answers within Slack's three seconds: one short transaction (2 s statement timeout). The author's display name is fetched afterwards with `users.info`, once per person, and kept on their messages.

Answers: 200 for anything kept, ignored or duplicated, and while migration 005 is missing (so Slack does not turn the subscription off); 401 for a bad, missing or stale signature; 400 for a body that is not JSON; 503 when the database cannot be reached, which Slack retries.

### Where a message is shown

Decided once, when it arrives, conservatively, and the reason is stored and shown under the message ("Filed here because it names module:purchase").

- **A job**, when the message is a reply in the thread of HQ's post about that job, or when it links to exactly one job on this HQ (`…/internal/control-room/map?area=work&job=<id>`) that exists.
- **A map item**, when it names exactly one item: by its id (`module:purchase`, `workflow:purchase.orders`), or by its full name as the registry or map shows it, when that name has at least two meaningful words ("Purchase Orders", "Receive stock", "Product & Stock"). One-word names ("Sales", "Ask", "Purchase") and names that are mostly filler ("For stock") are only matched by id, because they are everyday words. When two different items are named, neither is chosen. A longer name wins over a shorter one inside it.
- A message can be about a job and an item at once.
- **Unfiled**, otherwise: Today's "From Slack" lists it with **Attach to…** (any map item, or any job this founder can read) and **Not about anything**, which hides it. On an item or job, **Not about this · move to Unfiled** undoes a wrong match.

### Where founders see it

- **Today → From Slack** (founders only): the five latest filed messages, each with what it is about, then everything unfiled with the attach controls, and a link to the channel. When Slack is not set up the section says "Not set up" and which settings are missing — names only, never values — or that migration 005 is missing.
- **Job page → From Slack**: messages about that job. Hidden when there are none.
- **Item brief → From Slack**: messages about that item, under the agent verdict. Hidden when there are none.

Every place says: "Display only. Nothing written in Slack can approve, queue, cancel or run anything, and Slack text is never put into a plan, a prompt or a job." Message text is shown as plain text: Slack's `<link|label>` becomes "label (link)", and nothing in it becomes a clickable link except HQ's own "Open in Slack" permalink.

Founder API (`/api/internal/hq-worker/founder`): `GET` adds `slack: { state, missing, channelUrl, messages }` — for `?goal=` that job's messages (empty if the founder cannot read the job), for `?component=` that item's, otherwise the latest filed and the unfiled. `POST { action: "slack_file", ts, target: "attach" | "unfile" | "dismiss", component?, goal? }` files a message by hand; the item must be on the map and the job readable by that founder. Nothing is sent to Slack.

## Privacy and retention

- Stored per message: Slack user id and display name, text (at most 4,000 characters, control characters removed), timestamps (message, thread), permalink, whether it had files, where it is filed and by whom.
- Text that looks like a file path, a key or a token (`containsPrivateMaterial`) is **withheld**: no text is stored, and HQ shows "Withheld: it looked like it held a file path or a key. Read it in Slack."
- No files, attachments, reactions, channel history or member lists are fetched. HQ hears only messages written after the app joined the channel.
- The channel must be **public** in the workspace (HQ subscribes to `message.channels` only). Anyone in the Slack workspace can read a public channel, and every post there is seen by everyone in it. Keep merchant data out of the channel.
- **Retention.** Messages stay in the HQ database until a founder deletes them; the app's database login cannot delete them. A message deleted in Slack stays in HQ (deletions are ignored). Suggested practice: delete messages older than 90 days by hand in the Supabase SQL editor of the HQ project:

  ```sql
  delete from threadflo_hq.slack_messages where posted_at < now() - interval '90 days';
  delete from threadflo_hq.slack_events where received_at < now() - interval '7 days';
  ```

  `slack_events` only guards against Slack's retries (minutes); a week is plenty. `slack_posts` holds HQ's own posts (job id and timestamp, no text).

## Settings

Four values on the HQ's Vercel project, **Preview** environment (the HQ is a preview build), next to `THREADFLO_HQ_WORKER_TOKEN_SECRET`. HQ uses Slack only when all four are present and well formed; otherwise it posts nothing, accepts nothing (the events route answers 404) and the card says which are missing.

| Variable | Where to find it | Sensitive |
| --- | --- | --- |
| `THREADFLO_HQ_SLACK_BOT_TOKEN` | Slack app → OAuth & Permissions → Bot User OAuth Token (`xoxb-…`) | **Yes** — mark Sensitive |
| `THREADFLO_HQ_SLACK_SIGNING_SECRET` | Slack app → Basic Information → App Credentials → Signing Secret (32 hex characters) | **Yes** — mark Sensitive |
| `THREADFLO_HQ_SLACK_CHANNEL_ID` | Slack → the channel → channel name → About → Channel ID (`C…`) | No |
| `THREADFLO_HQ_SLACK_TEAM_ID` | Open Slack in a browser: the address is `app.slack.com/client/T…/C…`; the `T…` part is the team id (the `C…` part is the open channel's id) | No |

Keep the token and the secret out of chat, logs and git. HQ never logs them.

**Bot scopes (the minimum):**

- `chat:write` — post the notices to the channel (the bot must be a member of it).
- `channels:history` — required by Slack to receive `message.channels` events. HQ never calls a history method.
- `users:read` — `users.info`, to show the author's display name instead of a user id.

HQ calls exactly two Web API methods, `chat.postMessage` (to the configured channel only) and `users.info`. No `conversations.info`, so no `channels:read`.

## Setting it up

1. **Create the app.** Go to <https://api.slack.com/apps> → **Create New App** → **From a manifest**, pick the workspace and paste:

   ```yaml
   display_information:
     name: Threadflo HQ
     description: Posts HQ job notices to the founders' channel and shows the channel's messages in HQ. Display only.
   features:
     bot_user:
       display_name: Threadflo HQ
       always_online: false
   oauth_config:
     scopes:
       bot:
         - chat:write
         - channels:history
         - users:read
   settings:
     event_subscriptions:
       request_url: https://hq.threadflo.in/api/internal/hq-slack/events
       bot_events:
         - message.channels
     interactivity:
       is_enabled: false
     org_deploy_enabled: false
     socket_mode_enabled: false
     token_rotation_enabled: false
   ```

   Slack checks the Request URL straight away. It can only succeed once steps 4–6 are done (HQ answers only with the signing secret set); until then save the app with the warning and come back to **Event Subscriptions** to press **Retry**.
2. **Install it.** OAuth & Permissions → **Install to Workspace** → Allow. Copy the **Bot User OAuth Token**.
3. **Make the channel.** Create a **public** channel, for example `#hq`, with the founders in it. In the channel, type `/invite @Threadflo HQ`. Copy its **Channel ID** (channel name → About, at the bottom).
4. **Copy the four values into Vercel.** HQ project → Settings → Environment Variables → environment **Preview** only (not Production, not Development). Add `THREADFLO_HQ_SLACK_BOT_TOKEN` and `THREADFLO_HQ_SLACK_SIGNING_SECRET` as **Sensitive**, then `THREADFLO_HQ_SLACK_CHANNEL_ID` and `THREADFLO_HQ_SLACK_TEAM_ID`. If the HQ's preview variables are scoped to a branch, use the same branch as the other `THREADFLO_HQ_*` variables.
5. **Redeploy** the HQ deployment so it reads them.
6. **Apply the migration.** Take a manual backup, then run `supabase/hq/005_slack.sql` in the SQL editor of the HQ Supabase project, by hand, as 003 and 004 were. It is additive, changes nothing from 001–004 and can be run again.
7. **Check.** In Slack → the app → Event Subscriptions, press **Retry** until the Request URL shows Verified, then save. Write `module:purchase test` in the channel: within a few seconds it should appear on Today under "From Slack" and on the Purchase item's brief. The next queue notice appears in the channel as a post.

**Without migration 005** HQ posts nothing to Slack and keeps nothing; Today says "Slack is connected, but the HQ database is missing its Slack table (migration 005)"; the events route answers Slack 200 so the subscription stays on; pages check for the table with `to_regclass` first, so no page load puts an error in the database log. The queue, Macs, browser notifications and the rest of HQ are unaffected.

**Without the settings** nothing is posted or accepted and Today says which settings are missing.

## Tests

- `scripts/hq-slack-tests.ts` (in `test:atlas`, offline): settings, signature (good, tampered, wrong secret, stale, early, replayed later, missing), filtering (team, channel, DMs, bots, subtypes, edits, files), text screening and bounds, mention matching, the post's exact content and screening, the Web API client against a local fake (only the two methods, the token header, timeouts, failures), the route refusing before touching the database, the middleware exemption, and that no secret or Slack address is written in the code.
- The last test in `scripts/hq-worker-tests.ts` (`npm run test:hq-worker`, real Postgres): the "005 not applied" path (no error queries, nothing posted, events answered 200), the migration applied twice and its grants, posting once per notice under retries and races, Slack failures, withholding a handoff title, signed events end to end, idempotency on the event id, thread replies and links filed under jobs, items by id, unfiled messages filed by hand, withheld text, edits, display names, and the founder views.
- Slack itself is never called: every test uses a local fake. The first real post and the first real message are the acceptance check (step 7).

## Not built

Reading a private channel or direct messages; files; reactions; honouring deletions from Slack; re-filing a message when it is edited; posting anything other than the four notices; any action from Slack (buttons, slash commands, approvals); agents reading these messages as context.
