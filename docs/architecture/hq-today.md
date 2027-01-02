# HQ Today

Today is the founder HQ's first place. Since 26 December 2026 (v4, at Maadhavan's request) it is the two founders' to-do lists, side by side. Above them it shows only what waits on a founder before work can go on. Recent decisions and what changed since the last visit open from the foot of the page. The active work, which v3 showed beside the to-dos, is on **Work**. WhatsApp chats to answer are on **Sales**.

Design: Figma page **13 · Threadflo HQ · One HQ (source of truth)**, frame `119 · Today · v4 · Both lists` (213:1034). Frame 110 is v3, and frames 92–96 are the earlier v2.

## Rules

1. **Real data only.** Every row comes from a job, a Mac's event, a Slack note, a Logistics entry, one of HQ's own settings or an agent verdict. Nothing is example data.
2. **Nothing on Today starts or changes anything by itself.** Each attention row has one action, and it opens the place where a founder decides: the job page (approve, release, cancel), Logistics, the item's brief, or the Slack note in place (answer or attach). The first founder to act clears the row for both.
3. **Founders only**, like the rest of the founder API. Anyone else sees "Sign in as a founder" and Since you were last here.
4. **Plain words.** No codes, no fingerprints, no values of settings.
5. **Every to-do's text is screened** with Logistics' `looksSecret`, in the page while typing and on the server. Something that looks like a password is refused with "This looks like a password. Put it in the vault and link it here."

## The page, top to bottom

`?area=overview` or no area (`today.tsx`, `today.module.css`). The page reads nothing of its own: it uses the one founder API read (`GET /api/internal/hq-worker/founder`) the workspace makes for the whole HQ when it opens and on its 60-second refresh, plus the workspace snapshot for Since you were last here.

### Where each row lives

`attentionItems` in `lib/living-map/hq-today.ts` still works out every row below. `todayParts` decides where each one is shown:

- **Waiting on you**, the soft card on top: a plan to approve, an open question, and a stalled job to release. Three rows, then "n more". The card is not shown when nothing waits. The number beside **Today** in the top bar, in the tab title and on the app icon counts these (`attentionCount`).
- **Work**: stopped jobs fold into one line, with Start again and Dismiss, and a spent subscription is one line. An approved plan that waits for a Mac is a row in its Active list. None of these is on Today, or counted beside it.
- **Sales**: WhatsApp chats that wait for a reply or a follow-up, above the conversations on its WhatsApp tab (frame `120 · Sales · WhatsApp · Waiting`, 213:1306). They are counted beside **Sales** in the top bar (`salesCount`), and no longer beside Today, in the tab title or on the app icon.
- **Logistics**: renewals, one-person accounts, missing vault links and HQ settings are counted beside **Logistics** in the top bar (`logisticsCount`) and are no longer on Today.
- **Not on Today**: unfiled notes (a to-do note is already on a to-do list, a job draft is on Work) and out-of-date ratings (on the item).

| Kind | Shows when | Clears when | Action |
| --- | --- | --- | --- |
| Job stopped | A job failed in the last three days (the queue cannot close a failed job), or is paused | Three days pass, or it is resumed or cancelled | Open job |
| Out of tokens | A Mac reported `provider_exhausted` in the last day, until the time it gave (a day when it gave none) | The subscription resets | Open job |
| Job stalled | The Mac lost the job and has been silent for 30 minutes (the lease lapses 90 seconds after the last heartbeat; before 30 minutes the job is a Running now card, "Not heard from") | The same Mac reclaims it, or a founder releases or cancels it | Release (opens the job, where Release asks first) |
| Plan to approve | A plan waits for a founder's approval | Approved, replaced or cancelled | Approve plan |
| Waiting on a Mac | An approved plan waits for a Mac: for a person's click there, or for its own start of a small job | Confirmed or declined on the Mac | Open job |
| Question from Slack or a [chat](hq-chat-connector.md) | A question note is open | Marked answered | Answer (opens the note in place) |
| WhatsApp: Reply to / Follow up with | On a founder's own number that lists this founder: the contact wrote last over 24 hours ago (amber), or we wrote last and they have not answered for 3 days ([pilot README](../communications/pilot/README.md)) | Someone replies, or the contact is no longer tracked | Open chats |
| WhatsApp: Reply in / Follow up in | A group the founder chose: someone mentioned or replied to them over 24 hours ago (amber), or they wrote last and nobody answered for 3 days | They write in the group, or stop tracking it | Open chats |
| WhatsApp has stopped updating | The connector on a founder's Mac was refused or unlinked by WhatsApp, or has not been connected for a day. Shown first: the other WhatsApp rows may be out of date | It connects again | Open chats |
| Renewal | An account renews within 30 days or its date has passed (overdue first) | The date is moved on in Logistics | Renew (Logistics) |
| One person can sign in | An account has nobody besides its owner | Someone is added | Share access |
| Missing from vault | An account has no vault link or item name | One is recorded | Add link |
| HQ setting | A required setting is missing or malformed (`settingsStatus`, names only) | It is set on Vercel and the HQ redeploys | Open settings |
| Unfiled note (Slack or a chat) | An open to-do or job draft note is not filed under an item | Attached to an item | Attach (opens the note in place) |
| Rating out of date | The latest agent verdict for an item was judged against an older manifesto | The item is judged again | Re-rate (the item's brief) |

HQ checks its own settings and Logistics' entries itself; it never asks a founder to look in Vercel or the vault. It cannot read Vercel or the vault, so the design's "Setting HQ cannot see · Mark checked" row is not built.

### Active work, on Work

Work (`overview.tsx`) shows these rows, and since v4 Today does not. `runningCards`, `reviewCards` and `macRows`. One line per job (its title, the step in a tag, then what it is doing, where and for how long), and the whole line opens the job. Finished jobs whose draft pull request is open and not merged are listed for seven days as "Ready to review", three at most. Under the rows: the Macs in one sentence ("Mady’s Mac is busy · Advik’s Mac is free · Cloud is on").

One row per job a Mac holds, plus approved plans that wait for a Mac and jobs whose Mac has been silent for less than 30 minutes. Newest first. A card leaves when the job finishes.

| Step (tag) | When | Line |
| --- | --- | --- |
| Planning | `claimed`, `discovery` | "Writing the plan" and the Mac's latest progress line |
| Confirm on Mac (amber) | Approved in HQ, not yet confirmed on the Mac | "Approved in HQ. Waiting for someone to confirm it on <Mac>." Time reads "waiting 12 min". |
| Building | `running` | "Task 2 of 3" from the Mac's progress line ("V5 · 1/1 · 1/3 done") |
| Reviewing | `running`, the progress line mentions review | The progress line |
| Reading (judge job) | `running` | "… · read-only, changes nothing" |
| Checking (steward job) | `running` | "… · read-only" |
| Finishing | `candidate_ready` | "Recording the result" |
| Not heard from | `stalled`, under 30 minutes | "The Mac has been silent since 10:02. It may pick the job up again." |

With nothing running: "Nothing is running."

The founder API adds `activity: { progress, builders, exhausted }` (`todayActivity` in `lib/living-map/hq-worker.ts`): the latest screened `progress` line of each held or stalled job, the builder of each planned task, and the `provider_exhausted` events of the last day. All three only for jobs the founder can read. No packet, prompt or plan is returned.

### To-dos

One list for each founder, all open, in equal columns side by side. In a window too narrow for that they stack. The signed-in founder's comes first ("Your to-dos") when HQ knows which founder they are; otherwise the lists keep the setting's order, each under its founder's name. A list has two groups: **Today** (due today or overdue) and **Next** (five, then "n more"). A row shows the words, the date at its end, and where it came from only for a job or a Slack message. Labels come from `THREADFLO_HQ_SLACK_FOUNDERS` (else `mady` and `advik`), the same labels Logistics uses (`founderLabels` in `lib/living-map/hq-logistics.ts`). Which list is the signed-in founder's is worked out from their e-mail address (`founderLabelFor`: the label their address starts with, or the longest shared beginning of three letters or more; nobody is guessed when two fit equally). The address is not stored.

- **Any founder can do anything on either list:** add (quick add at the top of each list, owner and due date pickers), edit the words, reassign (picker or the row menu), set or clear a due date (Today, Tomorrow, This Friday, Next week, Pick a date…, No date), reorder by dragging, also from one list to the other (a blue line shows where it lands), mark done and back, delete.
- **Who changed it.** When the other founder changed a to-do after your previous visit to Today, the row says "Edited by Advik · changed the date · today 10:12", or "Moved here by Mady" for a reassignment. Each row stores who last changed it, as which founder, what they changed and when.
- **Order.** Overdue to-dos first (amber "Overdue · was due Thu 17 Dec"), then the founders' order. "Due today" is blue.
- **Done.** Done to-dos fold into "N done this week · Show". Done more than seven days ago they leave Today and stay stored.
- **Sources.** Every to-do says where it came from:
  - **Slack** ("From Slack · Mady", linked to the message): every note of kind `todo` (`/hq todo …`, or Send to HQ → To-do) becomes a to-do once HQ has read it (`finishNote` → `todoFromNote`). The owner is the one the note names, else whoever sent it. The first time HQ sees migration 008, every to-do note already sent is copied once (`backfillNoteTodos`). A note read again rewrites its to-do only while no founder has changed it in HQ. Changing the to-do never rewrites the note.
  - **HQ** ("Added in HQ by Mady").
  - **A chat** ("From a chat · Mady"): added by a founder from a connected Claude chat ([hq-chat-connector.md](hq-chat-connector.md), migration 011).
  - **Jobs** ("From job · <title>", linked to the job): when a job's result, verdict or report is ready (`candidate_ready` or `awaiting_delivery`, finished in the last fourteen days), "Review the result of “<title>”" goes on the list of the founder who queued it, once (or "Review the draft pull request for “<title>”" when the job opened one) (`syncJobTodos`, run on the founder API read). HQ must know which founder that is: they opened HQ once since 008. A handoff job belongs to a session, so its to-do reads "Review the result of a session job" and does not name it.
- One to-do per Slack note and per job (`unique (source, source_ref)`), so reading a note again, seeing a finished job again, or a deleted to-do never makes a second one.

### Finishing a to-do in place

Asked for by Maadhavan on 27 December 2026. Figma page 13, frames `123` (243:1094) and `124` (243:1334). Press a to-do and it opens under its row, one at a time. The line under it says where it stands: "Step 2 of 3", "8 of 20 added", "Question from Mady", "Yes or no", "Waiting on Advik".

| It asks for | What a founder does | What HQ does |
| --- | --- | --- |
| Steps | Ticks them, or presses a step's button: a link, a page of HQ, or Add files | The last tick finishes the to-do. Files go to HQ's files ([hq-files.md](hq-files.md)) under the step's category; enough of them ticks the step |
| An answer | Types it, or "I don't know" | Finishes the to-do. The founder who added it sees the answer on top of Today until they press Got it, or Ask again |
| Yes or no | Yes, or Not yet with a reason | Yes is kept as a decision and finishes it. Not yet stays on the list with the reason. **Neither releases, sends or runs anything** |

- **Who says which it is.** A to-do that ends with a question mark is a question. Otherwise a founder says so in the opened to-do, or a chat does when it adds it (`steps` or `answer` on `hq_add`, `hq_todo` for one already there). A chat cannot tick, answer or finish.
- **Stuck.** "Ask Advik" puts a question on the other list. The to-do says "Waiting on Advik", and the answer shows on it for as long as it is open. One question at a time.
- **The agent that adds a to-do writes its steps** (asked for by Maadhavan, 27 December 2026). `hq_add` refuses a to-do without `steps` or `answer`, unless it ends with a question mark, so this holds for every agent on the connector. `hq_today` marks the others `needsSteps`, and an agent that knows about one writes them with `hq_todo` without being asked. What a founder or another agent wrote is only replaced with `replace`, when the founder asks.
- **HQ writes the steps by itself** when a founder types a to-do in HQ or sends one from Slack, where no agent is there to do it. They count as `needsSteps` until a founder ticks or changes one, so an agent may better them. It happens after the request was answered (`stepsSoon`, `claimSteps`, `writeSteps`), usually within seconds; the row says "Writing the steps…". Not for a question or a finished job's to-do. Each new to-do is taken once; one that was missed is taken when Today is next opened within a day. Whatever a founder or a chat wrote meanwhile stays.
- **What the AI gets.** One call to the same model as Slack notes, with the to-do's words and nothing else. It may point only at places in `places` (`hq-todo-how-view.ts`), never at an address it wrote itself. The page says "HQ wrote these" until a founder ticks or changes one. "Try again" and "Write the steps for me" ask once more. At most 60 a day in all.
- **Keep as a decision** saves the question and its answer under Recent decisions, unfiled.
- Every text passes the same secret screen. A change made on an older copy is refused, except adding files.

### Groups, and what done looks like

Asked for by Maadhavan on 1 January 2027, when one list had 34 open to-dos.

- **Groups.** A to-do can be in one group, such as "Pilot". On a founder's list, what is due stays on top under Today; then each group is a heading with a count that folds its to-dos away, in the order the list has them; then "Not in a group", where a new to-do lands so it is seen. Which groups a founder opened is remembered on that browser. A list with no groups looks as before.
- **Who sets the group.** A founder, under Edit. An agent, with `group` on `hq_add` and `hq_todo`, reusing one of the groups `hq_today` lists. HQ's AI, when it writes the steps of a typed to-do, may pick one of the groups already in use and never makes a new one.
- **Done when.** One or two lines on what finished looks like, on top of the opened to-do. A founder writes it there; an agent sends `doneWhen`. Whoever writes the steps is given it.
- Saving either leaves the to-do's own copy as it was, so nobody is named as having changed it.

Stored in two more columns of `todo_how` (`supabase/hq/027_todo_groups.sql`, run once by a founder). Until then the lists show as before and the action answers `groups_unstored` (503).

Stored in `todo_how` (`supabase/hq/024_todo_steps.sql`, run once by a founder). Until then a to-do is a line and a tick box, and nothing else on Today changes.

### Recent decisions and Since you were last here

Two buttons at the foot of the page open them in place.

**Recent decisions**: decision notes sent from Slack in the last fourteen days, newest first, four at most, each with its item, who decided, when, and how HQ read it.

**Since you were last here**: four rows, then "Show all": other people's ledger entries and pull requests as before (`sinceLastVisit`), jobs that finished or stopped since the previous visit, and "Advik changed 2 to-dos". With nothing new: "Quiet since 09:15".

### Not on Today any more

Map at a glance, Integrations, Founders, the Threadflo goal card, Next up, "Notify me on this device" (still on Work), "Notes from Slack" (its to-dos are the to-do lists, its questions and unfiled notes are attention rows, its decisions are Recent decisions; every note is still on its item's brief), the passive "From Slack" list, and the session approval and active thread lists (still in Work's queue and on each item).

## Storage

`supabase/hq/008_todos.sql`, additive and safe to run again; 001–007 are unchanged. Take a manual backup before applying it.

- `threadflo_hq.todos`: `owner` (a label), `text` (one line, at most 200 characters), `due`, `position` (order within the owner's list), `status` (`open`, `done`), `source` (`slack`, `hq`, `job`), `source_ref` (the note's id or the job's goal, unique per source; empty for HQ), `created_by`/`created_label`, `updated_by`/`updated_label`/`last_change`/`updated_at`, `done_at`, `deleted_by`/`deleted_at`.
- `threadflo_hq.todo_founders`: which label a verified founder is, recorded when they open HQ, written only when it changes.
- Grants follow 004–007: RLS on, everything revoked from `public`, `anon`, `authenticated` and `service_role`; `threadflo_hq_writer` can select and insert, update only the editable columns (never where a to-do came from or who made it) and cannot delete.

**Before 008 is applied** Needs attention and Running now work; the to-do area says "Not set up yet"; Slack to-do notes stay on their items' briefs; to-do actions answer `todos_unstored` (503). HQ checks `to_regclass` first, so no query fails and nothing reaches the database log.

## API

Founder API (`/api/internal/hq-worker/founder`), founders only, on the hosted HQ only.

- `GET` (without `goal` or `component`) adds `activity`, `todos: { state, people, viewer: { id, label }, today, todos }` and `logistics: { state, today, accounts, settings }`. `today` is the date in India.
- `POST { action: "todo_add", text, owner, due? }`, `POST { action: "todo_edit", id, since, fields: { text?, owner?, due?, position?, status? } }`, `POST { action: "todo_delete", id, since }`, `POST { action: "todo_work", id, since, do, … }` where `do` is `steps`, `ask`, `tick`, `files`, `answer`, `seen`, `again`, `stuck`, `about` (`topic`, `doneWhen`) or `suggest` (`hq-todo-how.ts`). `since` is the `updatedAt` the page was shown. Refusals: `invalid_command` and `private_text` (400), `unknown_entry` (404), `entry_changed` (409: the other founder changed it first; the page shows their change), `todos_unstored` and `how_unstored` (503).

## Tests

- `scripts/hq-todo-how-tests.ts` in `test:atlas`, and `scripts/hq-todo-how-db-tests.ts` in `test:hq-worker` (real Postgres, every migration): finishing a to-do in place.
- `scripts/hq-today-tests.ts` in `test:atlas`: attention ranking, counts per kind, the folded line and the badge; what clears a row; stalled detection; the running steps; the Macs strip; the to-do lists, due words, "Edited by", where a dragged row lands; strict input and the secret screen; which list is the viewer's; founder-only API.
- `scripts/hq-worker-tests.ts` (`test:hq-worker`, real Postgres): before 008 nothing fails; 008 twice and its grants; the backfill and Slack notes once; add, edit, reassign, reorder, done and back, stale changes refused, soft delete; job to-dos once, for the founder who queued it.

## The way to WhatsApp

Today has no link to WhatsApp. On **Sales**, the WhatsApp tab has **All WhatsApp chats** when WhatsApp is on and at least one account lists the reading founder. It opens the outreach page (frames 97–99), which sits under Sales in the top bar and leads back to that tab.

## Differences from the frames

- No "Example data" tag: only real data is shown.
- "Out of tokens" offers **Open job**, not "Move job": a job that stopped for tokens has failed and cannot be moved.
- "Setting HQ cannot see · Mark checked" is not built: HQ shows only what it checks itself (missing or malformed settings, vault links, owners, renewals).
- "Rating out of date" uses the agent verdicts: a verdict is out of date when its manifesto changed. Approved ratings with merged changes since are not counted (that needs the GitHub feed, which only some pages read).
- "All decisions →" is not shown: there is no decisions page yet.
- Pickers are native selects styled as the frame's chips; the row menu has Edit, Move to <founder>'s list, Set due date, Open in Slack or Open job, and Delete.
- The Slack source reads "From Slack · Mady", not "From #founders": HQ does not keep the channel's name.

### Which list is yours

`THREADFLO_HQ_FOUNDER_LABELS` (Vercel **Preview**, not secret) names each founder's list by HQ user id: `<user id>:mady,<user id>:advik`. The labels must be ones `THREADFLO_HQ_SLACK_FOUNDERS` uses. A founder not listed there falls back to a guess from their email, which often fails (an email like `aharlalka28@…` says nothing about "advik").
