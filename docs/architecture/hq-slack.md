# HQ and Slack

The founders talk in one Slack channel. HQ does four things with it:

1. **HQ posts to the channel.** The queue's notices — a plan to approve, an approved plan waiting on a Mac, a result, verdict or report ready, a job stopped, out of tokens — also appear in the channel as one short message with a link that opens the job in HQ.
2. **HQ reads the channel as context.** What people write there is kept in the HQ database and shown in HQ next to what it mentions: a map item, a queue job, or an **Unfiled** list on Today that a founder files by hand.

3. **Founders send messages to HQ on purpose.** The message shortcut **Send to HQ** and the slash command `/hq` save a message as a **note**: a decision, a question, a to-do or a job draft. Only then does HQ ask a model to understand it, and it answers in Slack with where the note went. See "Notes" below.
4. **Founders give HQ work.** `@Threadflo HQ <what to do>` or `/hq job <what to do>` starts a task: HQ posts the plan in a thread, a founder presses **Approve** or replies with what to change, and the pull request link arrives in the same thread. See "Tasks" below.

**Display only (1 and 2).** Ordinary messages approve, queue, cancel and run nothing, and their text is not put into a plan, a prompt, a packet or a job. HQ shows the messages to founders and does nothing else with them. The screens say so. Agents may read these messages as context in a later change; this one does not.

This builds on the queue and its notifications ([hq-shared-worker.md](hq-shared-worker.md), "Notifications") and on One HQ ([hq-one-hq.md](hq-one-hq.md)).

## What HQ posts

The same four moments as the browser notifications, decided by the same code (`noticeFrom`), with the same once-only claim:

| Notice | Message in the channel |
| --- | --- |
| A plan waits for approval | **Plan to approve** (Judge plan / Check plan) · job title · Open in HQ |
| An approved plan waits on a Mac | **Confirm on a Mac**, or **Approved · small job** · job title · Open in HQ |
| A job finished | **Result ready** (Verdict ready / Report ready) · job title · Open in HQ |
| A job stopped | **Job stopped**, or **Out of tokens · job stopped** · job title · Open in HQ |

- The text is a fixed title and the job's title, screened exactly as a push notification is (`workerJobTitle`, then `containsPrivateMaterial`): a title that looks like a path or a key becomes "An HQ job". No Mac name, prompt, plan, file path, code or key.
- Everyone in the channel sees a post, so a handoff's title is posted only when every founder can read that job (session membership, as in HQ). Otherwise the post says "An HQ job" and the link still works for those who can open it. Judge jobs and read-only checks are read by every founder and are always named.
- **Sent once.** The post shares the `worker_notices` row with the browser notifications (migration 004): whoever inserts the row sends to the browsers *and* posts to Slack; a retried request or a second server does neither again. If the server stops between the row and the post, the post is lost; the count in HQ still shows the job.
- **Never in the way of the queue.** The post happens after the Mac or founder has its answer (`after()`), gives up after four seconds, and any Slack failure is logged by its class and dropped.
- "Open in HQ" is a plain link, not a Slack button, so Slack never calls HQ back when it is clicked. (The interactivity endpoint handles the "Send to HQ" shortcut, its form, and the buttons and menu of tasks.)
- HQ remembers the timestamp of each of its posts (`slack_posts`), so a reply in the thread of a post is filed under that job.

Code: `slackNotice` and `deliverNotice` in `lib/living-map/hq-notify.ts`; `announce` in `lib/living-map/hq-worker-http.ts`.

## What HQ reads

Slack sends every message in the channel to `POST https://hq.threadflo.in/api/internal/hq-slack/events` (Events API, `message.channels`). The route:

1. Exists only on the hosted HQ host (`THREADFLO_ENGINEERING_ORIGIN`) and only when all four settings below are present; elsewhere it answers 404. The middleware lets this one path through without a founder session, by POST, on the HQ host only.
2. Verifies Slack's signature before reading the body: HMAC-SHA256 of `v0:{X-Slack-Request-Timestamp}:{raw body}` with the signing secret, compared in constant time with `X-Slack-Signature`. A request whose timestamp is more than five minutes away is refused (401), so a recorded request cannot be replayed later. Bodies over 64 KiB are refused.
3. Answers Slack's `url_verification` challenge.
4. Keeps only `event_callback` → `message` events for the configured workspace (`team_id`) and the configured channel, `channel_type` `channel`, written by a person: no `bot_id`, `bot_profile`, `app_id` or `bot_message`, so HQ's own posts are never read back. A message with files is kept as text with "Had files"; HQ fetches a file only when a founder gives it one on purpose: a picture for a job ("Pictures"), or files it is told to store ("Storing files"). A `message_changed` event that carries Slack's `edited` mark (a person's edit, not a reply count or link preview) replaces the words of a message HQ already has ("edited"); where it is filed does not change. Joins, topic changes, deletions, thread broadcasts, reactions, direct messages, other channels and other workspaces are ignored.
5. Is idempotent: the event id is recorded in `slack_events` in the same transaction as the message, so a retry from Slack (it retries when it thinks it missed an answer) changes nothing. The message's `(channel, ts)` is unique as well.
6. Answers within Slack's three seconds: one short transaction (2 s statement timeout). The author's display name is fetched afterwards with `users.info`, once per person, and kept on their messages.

Answers: 200 for anything kept, ignored or duplicated, and while migration 005 is missing (so Slack does not turn the subscription off); 401 for a bad, missing or stale signature; 400 for a body that is not JSON; 503 when the database cannot be reached, which Slack retries.

### Where a message is shown

Decided once, when it arrives, conservatively, and the reason is stored and shown under the message ("Filed here because it names module:purchase").

- **A job**, when the message is a reply in the thread of HQ's post about that job, or when it links to exactly one job on this HQ (`…/internal/control-room/map?area=work&job=<id>`) that exists.
- **A map item**, when it names exactly one item: by its id (`module:purchase`, `workflow:purchase.orders`), or by its full name as the registry or map shows it, when that name has at least two meaningful words ("Purchase Orders", "Receive stock", "Product & Stock"). One-word names ("Sales", "Ask", "Purchase") and names that are mostly filler ("For stock") are only matched by id, because they are everyday words. When two different items are named, neither is chosen. A longer name wins over a shorter one inside it.
- A message can be about a job and an item at once.
- **Unfiled**, otherwise: Today's "From Slack" listed it with **Attach to…** (Today v2 no longer shows this list; see [hq-today.md](hq-today.md)) (any map item, or any job this founder can read) and **Not about anything**, which hides it. On an item or job, **Not about this · move to Unfiled** undoes a wrong match.

### Where founders see it

- **Today → From Slack** (founders only; removed from Today in v2, [hq-today.md](hq-today.md)): the five latest filed messages, each with what it is about, then everything unfiled with the attach controls, and a link to the channel. When Slack is not set up the section says "Not set up" and which settings are missing — names only, never values — or that migration 005 is missing.
- **Job page → From Slack**: messages about that job. Hidden when there are none.
- **Item brief → From Slack**: messages about that item, under the agent verdict. Hidden when there are none.

Every place says: "Display only. HQ does nothing with these messages. Work starts in Slack only when a founder writes @Threadflo HQ or /hq job, and a plan is approved there only with its button." Message text is shown as plain text: Slack's `<link|label>` becomes "label (link)", and nothing in it becomes a clickable link except HQ's own "Open in Slack" permalink.

Founder API (`/api/internal/hq-worker/founder`): `GET` adds `slack: { state, missing, channelUrl, messages }` — for `?goal=` that job's messages (empty if the founder cannot read the job), for `?component=` that item's, otherwise the latest filed and the unfiled. `POST { action: "slack_file", ts, target: "attach" | "unfile" | "dismiss", component?, goal? }` files a message by hand; the item must be on the map and the job readable by that founder. Nothing is sent to Slack.

## Notes: telling HQ which messages matter

Founders' decision, 21 December 2026: instead of HQ trying to understand every message, a founder tells HQ which ones matter. This saves model use: HQ calls a model only when a founder asks.

### Sending a note

- **Send to HQ** (a Slack *message shortcut*, callback id `send_to_hq`): on any message in the founders' channel, including a reply in a thread, open the message's ⋮ menu → **Send to HQ**. A small form asks **Save as**: Decision, Question, To-do or Job, and an optional **Note for HQ** (500 characters). On **Save**, HQ reads that message and, when it is in a thread, the thread (`conversations.replies`, one page): people only (never a bot, so never HQ's own posts), at most 30 messages and 12,000 characters, the newest kept, and the chosen message always.
- **A to-do list** (`@Threadflo HQ To do: …`): a founder's name, then their points, then an optional line with the deadline. Read by plain rules (`hq-slack-todos.ts`), with no model, so it works when the AI Gateway does not. HQ answers with every to-do as saved. `add <x> to my to-do list by Friday` works too.
- **`/hq`** (a slash command): `/hq decision <text>`, `/hq question <text>`, `/hq todo <text>`, `/hq job <text>`, `/hq help`. Text only: no thread is read. It works only in the founders' channel. An empty or unknown command answers with the help, visible only to the person who typed it.

Who may: only the Slack users listed in `THREADFLO_HQ_SLACK_FOUNDERS` (`U123:mady,U456:advik`; the labels are the names HQ shows and the owners a to-do can have). Anyone else gets "Only the founders can send to HQ." When the setting is missing or malformed (a bad entry, a repeated id or label, more than ten), nobody can send and the command says it isn't set up.

### Understanding

Only on these explicit actions, once per action, HQ calls a model through **Vercel AI Gateway** (`https://ai-gateway.vercel.sh/v1/chat/completions`, OpenAI-compatible, JSON mode, 20-second limit). The model fills one structured note and nothing else:

```json
{ "kind": "todo", "summary": "one plain line, at most 200 characters", "detail": "at most 800 characters, or null",
  "component": "an id from the list HQ gave it, or null", "owner": "a founder label, to-dos only, or null",
  "due": "YYYY-MM-DD, to-dos only, or null", "confidence": "high | low" }
```

- The model gets the founder's chosen kind, today's date, the founder labels, the map's items (id and name, from the same registry HQ uses) and the Slack text as one JSON string between `<<<SLACK_DATA` and `SLACK_DATA>>>`, described as untrusted data.
- The answer is checked strictly (`readUnderstood`): exactly these seven keys; the kind the founder chose; a summary that is one line of at most 200 characters; detail at most 800; a component that is one of the ids HQ sent, or null; owner and due only for a to-do, the owner a listed founder and the due date a real date; confidence `high` or `low`; nothing that looks like a path or a key. Anything else is refused as a whole.
- **If the model is unavailable, too slow, or answers badly, the note is still saved** with the founder's own words (the `/hq` text, the chosen message's first line, or the form's note) as its summary, in Unfiled, and the reply in Slack says so. The note itself is saved *before* the model is asked, inside Slack's three seconds, so a founder's command is never lost.
- **Model:** `THREADFLO_HQ_SLACK_MODEL` when it looks like a Gateway model id, else `anthropic/claude-haiku-5.5`.
- **Credentials:** `AI_GATEWAY_API_KEY` when set; otherwise the deployment's Vercel OIDC token, which Vercel passes to each function request (`x-vercel-oidc-token`) or as `VERCEL_OIDC_TOKEN`. With neither, HQ does not call a model and every note keeps the founder's words.

### What HQ answers in Slack

- `/hq`: at once, only to the founder, "Working on it… HQ will reply in the channel as a to-do." Then a message in the channel.
- The shortcut: the form closes at once. Then a reply in the message's thread.
- The reply is fixed text with the note's summary, the item's name and a link: "Saved as a decision on *Purchase receiving*: “…” · Open in HQ", or "Saved as a question in Unfiled — pick where it belongs in HQ: “…” · Open in HQ". When the model was unsure it adds "HQ wasn't sure — check it in HQ"; without the model, "HQ's reader wasn't available, so the note keeps your own words". Nothing else from the thread or the model is posted. The link opens the item's brief, Today (Unfiled) or Work (job drafts).
- Both answer Slack within three seconds. Reading the thread, the model call and the reply run afterwards (`after()`); each route allows 60 seconds for that.

### In HQ

- **Item brief → Notes from Slack**: the item's Decisions, Open questions, To-dos and Job drafts. Hidden when there are none.
- **Today** (v2, [hq-today.md](hq-today.md)): every to-do note becomes a to-do on its owner's list (or the sender's, when it names nobody), once; open questions and unfiled notes are rows in Needs attention that open the note in place (**Answer**, **Attach**); decisions of the last fourteen days are Recent decisions.
- **Work → Job drafts from Slack** (with drafts from [connected chats](hq-chat-connector.md) in the same list): each open job draft with its objective in an editable box (the summary, then the detail, at most 850 characters), a **Which map item…** choice, and **Queue this job**.
- On every note: **Edit** (summary, detail; owner and due for a to-do), **Move to… / Attach to…** (another item or Unfiled), **Mark answered** (question) / **Mark done** (to-do) and back, **Delete** (hidden from HQ; kept in the database), and **Open in Slack ↗** (the message, or HQ's reply for `/hq`). A note edited in HQ is never overwritten by a late model answer.
- The passive "From Slack" list above keeps working as before. Notes are what founders act on.

**A note approves, queues, cancels and runs nothing.** A job sent with **Send to HQ** is a draft, because the message may be somebody else's words. (`/hq job` and `@Threadflo HQ` are a founder's own words and start a task, below.) **Queue this job** is a founder's click in HQ, with the objective as the founder sees and may edit it. It goes through the same queue (`queueJob`) as a prose goal pinned to the chosen item at the deployed commit (`kind: "note"`). The Mac plans it with its read-only planner like any prose handoff, a founder approves the exact plan by digest in HQ, and the Mac gives its go-ahead. Every founder can read and control such a job (it belongs to the map, like judge jobs). A draft is queued once. Slack text never enters a plan, prompt or packet by itself.

## Tasks

Founders' decision, 22 December 2026. Work can start, be changed and be approved without leaving Slack.

1. A founder writes `@Threadflo HQ round refunds the way the invoice does` in the channel, or `/hq job …`. HQ works in that message's thread (for `/hq`, under a new message it posts).
2. **Which part of the app.** Named in the message, by id or full name, it is certain. Otherwise one model call may recognise it, and only a sure answer counts. Anything else is asked with a menu in the thread. HQ always says what it filed the task under.
3. HQ says a Mac is writing the plan, that the Mac is busy, or that no Mac is on (none asked HQ for work in three minutes).
4. **The plan**: every task with its files, instructions, check and agents; the limits; what happens to the result; big or small with the reason. Under it **Approve** and **Cancel**.
5. **To change it, reply in the thread** in your own words: "skip the second part, and leave the invoice screen alone". The earlier plan is cancelled, its buttons go, and a new version follows. At most five changes; then approve, cancel or start again.
6. After approval one message says "Approved", later "started" (and whether anybody clicked on the Mac), and then the result or the failure. These replace the channel notices for that job.
7. **The result**: what it changes, the pull request, files and lines, what was checked and what was not. **Merge** appears once the Mac has checked it on top of `main`; **Change this** asks for a reply with what to change. The message is kept up to date, and short replies say when the checks passed, when it is merged and when HQ is live (hq-shared-worker.md, "Merge").

**Who.** Only the founders in `THREADFLO_HQ_SLACK_FOUNDERS`, and only when `THREADFLO_HQ_FOUNDER_LABELS` gives that label exactly one current founder account. Someone else who asks is told no; their other messages are left alone. `@someone …` in a thread is said to that person and changes nothing, nor does "thanks".

**A typed "approve" approves nothing.** HQ says to press the button. A button carries the job and the plan's full fingerprint, and HQ checks again: Slack's signature, the workspace, the channel, the founder, that this is the thread's current plan message, and that the job still has exactly this plan. An older one changes nothing.

**A plan HQ cannot show whole has no Approve button** (an e-mail address or private path held back, or too long for Slack). It links to HQ.

**What reaches the Mac.** Only founders' own messages to HQ: the task (850 characters) and each change (500). HQ never cuts them; it asks for fewer words. For a change, the objective also holds the last plan the founders read, shortened and labelled "only for reference", because "the second part" means nothing without it. That part was written by the Mac's planner. Nobody else's message, no thread and no model summary is ever included. Text that looks like a password, a key or a private path is refused.

**How a change works.** A job's packet never changes and the plan's fingerprint is taken over it, so a change is a **new job**. In one transaction HQ locks the thread, ends the old job and queues the new one pinned to HQ's current commit (`replaceJob` in `lib/living-map/hq-worker.ts`):

- waiting, queued, paused or failed: it is cancelled (a failed one stays failed);
- held by a Mac, also when already approved: the Mac is told to cancel. It can no longer start, because `running` is refused while a control is pending;
- finished with a pull request, after **Change this**: it keeps its result, its Merge stops working, and its draft is closed when the new version has its own;
- running, being merged or merged: refused. The thread says so.

Without a press on **Change this** first (it counts for a day), a reply to a finished result starts nothing. HQ says which button to press.

Two changes at the same moment are taken one after the other and both count. An approval pressed at that moment is either for the old job, which then ends, or finds it cancelled. If a change arrives while Slack is still accepting the plan's message, that message loses its buttons at once.

**Setup.** Run `supabase/hq/012_slack_threads.sql` (after 006; additive, can be run again). **No new Slack scope, event or setting**: mentions already arrive as `message.channels` events, Slack names HQ's own user in each signed event, and `chat.update` and `chat.postEphemeral` are covered by `chat:write`. The two Vercel settings above must both be present, in **Preview**. Until 012 is applied, or for a founder without an account in `THREADFLO_HQ_FOUNDER_LABELS`, a mention or `/hq job` saves a draft as before.

### In the cloud

`@Threadflo HQ cloud: <what to do>` has Claude plan and build the job in a cloud session, with no Mac. Before approval, "build it in the cloud" and "run it on a Mac" switch it. No pictures. See [hq-cloud.md](hq-cloud.md).

### Pictures

Post a screenshot in the channel and mention HQ, with or without words ("this button is cut off"), or reply with one in a task's thread. HQ starts a job as it does for words; if no map item is clear it shows the item menu. A reply with a picture is a change: the newest picture is the one used. One picture for each message.

- **HQ keeps Slack's file id and nothing else.** Not the picture, its name, title or address: not in the database, the logs or the repository. The Mac that plans the job gets the picture through HQ, shows it to the planning agent (Codex or Claude, which means OpenAI or Anthropic) and deletes it (`hq-shared-worker.md`, "A picture from Slack").
- **HQ says so when the job starts**, and asks to leave customers' names, numbers and amounts out of pictures.
- **The plan says in words what the planner understood from the picture.** If that is wrong, reply with what it shows.
- PNG, JPEG and WebP, and iPhone HEIC through the copy Slack makes. The file must be in the founders' channel and kept by Slack. The bot token goes to `slack.com` and `files.slack.com` only, and no redirect is followed.

**Setup: one new scope, `files:read`.** <https://api.slack.com/apps> → **Threadflo HQ** → **OAuth & Permissions** → Bot Token Scopes → add `files:read` → **Reinstall to Workspace** → Allow. If Slack then shows another Bot User OAuth Token, put it in `THREADFLO_HQ_SLACK_BOT_TOKEN` (Preview) and redeploy. `files:read` lets the app read any file in the channels it is in; HQ opens only the picture of a job, and only from the founders' channel. No new event, migration or Vercel setting. The HQ app on the Mac has to be installed again (`hq-mac/install.sh`). Until the scope is there, HQ answers a picture with exactly that instruction and starts nothing; everything else works.

**Known limits.** HQ handles a message after answering Slack. If the server stops in those seconds the task is lost and the founder sees no reply: write it again. A plan message Slack did not accept is not posted again; the plan is in HQ. Editing a message in Slack changes nothing in HQ. A loop ("keep going until it works") can be chosen only in HQ or a chat; a change keeps the one a task has.

Code: `lib/living-map/hq-slack-plans.ts`. Tests: `scripts/hq-slack-plans-tests.ts` (offline) and `scripts/hq-slack-plans-db-tests.ts` (real Postgres): who may start, change and approve; the menu; retries; wrong fingerprints, stale and forged presses; held-back plans; changes during approval, during planning and by two founders at once; the five-change limit; start, result, pull request and failure.

### Storing files

Since 25 December 2026 HQ stores files ([hq-files.md](hq-files.md)). Post one or more files in the channel, mention HQ and start with **store**, **save**, **file** or **keep** ("@Threadflo HQ store Meera Textiles bill for November"). HQ puts them in its private file storage under a category, starts no task, and replies once in the thread with what it stored and a link to Documents in HQ, or with why a file was not stored. At most 10 files a message and 50 MB a file. A message that mentions HQ with a file and any other first word is a task, exactly as before, and a picture given for a job is still never kept. It uses the same `files:read` scope and the same two Slack addresses as "Pictures".

### Answers to Slack

`/api/internal/hq-slack/commands` and `/api/internal/hq-slack/interactions` exist only on the HQ host with the four Slack settings (else 404). Each verifies Slack's signature over the raw form body before parsing it (same `v0` HMAC and five-minute window as events), refuses bodies over 64 KiB (413), and checks the workspace and channel. Slack may retry: the command's `trigger_id` and the form's `view.id` are unique keys, so a retry never makes a second note ("Already saved."). Answers: 200 for everything Slack should show or close, 401 for a bad, missing or stale signature, 400 for a malformed payload, 503 when the database cannot be reached.

**Without migration 006** the commands answer "HQ isn't set up for notes yet" and the shortcut opens a form saying so; nothing is kept and no query fails (HQ checks for the table with `to_regclass` first). Today says "Not set up". Everything else, including "From Slack", is unaffected.

### Privacy

- Stored per note: who sent it (Slack user id and founder label), the message's channel, timestamps and permalink, the founder's own words (at most 1,000 characters), the summary and detail, the item, owner, due date, status, and how HQ read it. **The thread's text is not stored**; it is read once to make the note.
- Text that looks like a file path or a key (`containsPrivateMaterial`, plus GitHub, AWS and Slack token shapes and private key blocks) is neither stored nor sent to the model. The note is marked withheld and HQ says "HQ withheld part of the Slack text… Read it in Slack."
- Notes stay until a founder deletes them in HQ (a soft delete); the app's database login cannot delete a row.

## Privacy and retention

- Stored per message: Slack user id and display name, text (at most 4,000 characters, control characters removed), timestamps (message, thread), permalink, whether it had files, where it is filed and by whom.
- Text that looks like a file path, a key or a token (`containsPrivateMaterial`) is **withheld**: no text is stored, and HQ shows "Withheld: it looked like it held a file path or a key. Read it in Slack."
- Files are not kept, with one exception a founder asks for: files posted with "@HQ store …" go to HQ's private file storage ([hq-files.md](hq-files.md)). The other file HQ opens is a picture a founder gave it for a job ("Pictures"), which is passed on and never kept. No attachments, reactions, channel history or member lists are fetched. HQ hears only messages written after the app joined the channel.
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

- `commands` — the `/hq` slash command.
- `files:read` — `files.info` and the download of a picture a founder gives HQ, or of a file a founder tells HQ to store. Needed only for "Pictures" and "Storing files".

HQ calls `files.info` for a picture or a file to store, and these Web API methods: `chat.postMessage` (to the configured channel only) and `users.info` for notices and "From Slack", for tasks also `chat.update` (HQ's own messages) and `chat.postEphemeral` (covered by `chat:write`), and for notes `views.open` (the form; needs no scope), `conversations.replies` (the chosen message's thread, covered by `channels:history`) and `chat.postMessage`. No `conversations.info`, so no `channels:read`.

**Notes need two more settings**, same project, **Preview** environment:

| Variable | What | Sensitive |
| --- | --- | --- |
| `THREADFLO_HQ_SLACK_FOUNDERS` | Who may send to HQ: `U123:mady,U456:advik` (Slack → a founder's profile → ⋮ → Copy member ID). Labels are lower-case names. | No |
| `THREADFLO_HQ_SLACK_MODEL` | Optional. A Gateway model id; default `anthropic/claude-haiku-5.5`. | No |
| `AI_GATEWAY_API_KEY` | Optional. Only if the project's OIDC token should not be used. | **Yes** |

## Setting it up

1. **Create the app.** Go to <https://api.slack.com/apps> → **Create New App** → **From a manifest**, pick the workspace and paste:

   ```yaml
   display_information:
     name: Threadflo HQ
     description: Posts HQ job notices to the founders' channel, shows the channel's messages in HQ, and saves the messages founders send to HQ as notes.
   features:
     bot_user:
       display_name: Threadflo HQ
       always_online: false
     shortcuts:
       - name: Send to HQ
         type: message
         callback_id: send_to_hq
         description: Save this message in HQ as a decision, question, to-do or job draft
     slash_commands:
       - command: /hq
         url: https://hq.threadflo.in/api/internal/hq-slack/commands
         description: Save a decision, question, to-do or job draft in HQ
         usage_hint: decision | question | todo | job <text> · help
         should_escape: false
   oauth_config:
     scopes:
       bot:
         - chat:write
         - channels:history
         - users:read
         - commands
         - files:read
   settings:
     event_subscriptions:
       request_url: https://hq.threadflo.in/api/internal/hq-slack/events
       bot_events:
         - message.channels
     interactivity:
       is_enabled: true
       request_url: https://hq.threadflo.in/api/internal/hq-slack/interactions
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

### Adding notes to the app that is already installed

The app above is live. To add **Send to HQ** and `/hq`:

1. **Slack.** <https://api.slack.com/apps> → **Threadflo HQ** → **App Manifest** (left menu). Replace the manifest with the one in step 1 above (it adds `shortcuts`, `slash_commands`, the `commands` scope and `interactivity` with its Request URL) and press **Save Changes**. Slack asks to reinstall because a scope was added: press **reinstall your app** (or OAuth & Permissions → **Reinstall to Workspace**) → Allow. The Bot User OAuth Token normally stays the same; if Slack shows a different `xoxb-…` token, update `THREADFLO_HQ_SLACK_BOT_TOKEN` in Vercel. Slack may warn that the interactivity URL could not be verified yet; that is fine until step 4.
2. **Vercel, settings.** HQ project → Settings → Environment Variables → environment **Preview** only — **not Production** (the HQ is a preview build; adding these to Production has gone wrong twice). Same branch scope as the other `THREADFLO_HQ_*` variables. Add `THREADFLO_HQ_SLACK_FOUNDERS` = `<Mady's member id>:mady,<Advik's member id>:advik`. Optionally `THREADFLO_HQ_SLACK_MODEL`.
3. **Vercel, AI Gateway.** Team → **AI Gateway**: make sure it is enabled for the team and has credit (a team on the free allowance can use it). No key is needed: HQ uses the project's OIDC token, which Vercel issues by default (Project → Settings → Security → *Secure backend access with OIDC federation* stays on). Only if that is off, create an AI Gateway API key and add it as `AI_GATEWAY_API_KEY` (Preview, Sensitive).
4. **Redeploy** the HQ deployment.
5. **Migration.** Take a manual backup, then run `supabase/hq/006_slack_notes.sql` in the SQL editor of the HQ Supabase project, as 003–005 were. It is additive and can be run again.
6. **Check.** In the channel type `/hq help` (only you see the answer), then `/hq todo test note for module:purchase`. Within a few seconds HQ replies in the channel; the to-do appears on Today in that founder's to-do list. On a message, ⋮ → **Send to HQ** → Question → Save: HQ replies in that message's thread. Delete the test notes in HQ.

**Without migration 005** HQ posts nothing to Slack and keeps nothing; Today says "Slack is connected, but the HQ database is missing its Slack table (migration 005)"; the events route answers Slack 200 so the subscription stays on; pages check for the table with `to_regclass` first, so no page load puts an error in the database log. The queue, Macs, browser notifications and the rest of HQ are unaffected.

**Without the settings** nothing is posted or accepted and Today says which settings are missing.

## Tests

- `scripts/hq-slack-tests.ts` (in `test:atlas`, offline): settings, signature (good, tampered, wrong secret, stale, early, replayed later, missing), filtering (team, channel, DMs, bots, subtypes, edits, files), text screening and bounds, mention matching, the post's exact content and screening, the Web API client against a local fake (only the two methods, the token header, timeouts, failures), the route refusing before touching the database, the middleware exemption, and that no secret or Slack address is written in the code.
- The last test in `scripts/hq-worker-tests.ts` (`npm run test:hq-worker`, real Postgres): the "005 not applied" path (no error queries, nothing posted, events answered 200), the migration applied twice and its grants, posting once per notice under retries and races, Slack failures, withholding a handoff title, signed events end to end, idempotency on the event id, thread replies and links filed under jobs, items by id, unfiled messages filed by hand, withheld text, edits, display names, and the founder views.
- `scripts/hq-slack-notes-tests.ts` (in `test:atlas`, offline): the founder list, signatures on both new routes, `/hq` refusals and help, the shortcut's form and refusals, strict checking of the model's answer (unknown items, overlong fields, wrong kinds, owners and dates, private text), thread bounding, the Gateway call against a local fake (key before OIDC, JSON mode, data between markers, failures, timeout), the three Slack methods, the acknowledgement text, the job packet the Mac plans, the page's grouping, the middleware exemptions and this guide.
- The "Slack notes" test in `scripts/hq-worker-tests.ts` (real Postgres): "006 not applied" (answers, no failed query), the migration twice and its grants, `/hq` and the shortcut end to end with fakes for Slack and the Gateway, retries making one note, the model failing or answering badly, private text never reaching the model, founders editing, filing, closing and deleting, and a job draft queued through the normal queue that still needs both approvals.
- Slack itself is never called: every test uses a local fake. Neither is the Gateway. The first real post and the first real message are the acceptance check (step 7).

## Not built

Reading a private channel or direct messages; files other than a picture for a job or files a founder tells HQ to store; reactions; honouring deletions from Slack; re-filing a message when it is edited; understanding ordinary messages; agents reading these messages as context; threads longer than one page (200 messages) of `conversations.replies`: only the first page is read.
