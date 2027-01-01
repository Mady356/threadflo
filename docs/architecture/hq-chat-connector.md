# HQ in Claude, ChatGPT and Gemini chats

Founders' decision, 22 December 2026. A founder says "add this to HQ" in any Claude chat (claude.ai, the desktop and phone apps, Claude Code) and it appears in HQ as a **draft job** on Work, or as a decision, a question or a to-do. A chat can also read enough of HQ to be useful.

Second decision, the same day: a chat may also **queue** that draft, show the whole **plan**, **approve** it, and **pause, resume or cancel** a job, so a founder does not have to change screens. Each founder chooses this when connecting: **Allow, with queue and approve**, or **Allow drafts and reading only**. To change it, revoke the connection and connect again.

Third decision, 25 December 2026 (Maadhavan): a chat may also read the **Sales** sheet, add a person to it and change a person's line, so that outreach and replies reach HQ without retyping.

**No chat can confirm a job on the Mac.** A big job always waits for a person's click there, because a chat also reads text other people wrote and can be misled by it. A small job skips the click only on a Mac where a person switched that on (hq-shared-worker.md, "Big and small jobs"); the most it can lead to is a draft pull request nobody has to merge. Merging takes a founder's own press on Merge in HQ or Slack: no chat tool can do it, ask for its check or ask for a change to it. A chat also never opens a pull request the plan did not include, changes a rating, or edits or deletes anything in HQ, except that it may change a person's line in Sales.

## Setting it up

### Once, for HQ

There is nothing to add in Vercel: no secret, no variable, no Supabase setting. The connector uses what the hosted HQ already has. (HQ's settings belong in **Preview**, never Production. The ones it relies on by name: `THREADFLO_ENGINEERING_ORIGIN`, `THREADFLO_OPERATOR_USER_IDS`, `THREADFLO_ENGINEERING_FOUNDER_IDS`, `THREADFLO_HQ_DATABASE_URL`, and for names `THREADFLO_HQ_FOUNDER_LABELS`.)

1. Merge the change and let HQ deploy.
2. Take a manual backup of the HQ Supabase project. Then open its SQL editor, paste `supabase/hq/011_chat_connector.sql` and press **Run**. It needs 003 and 008, which are already applied, and can be run again.
3. Open HQ → **Connections** → **Connected chats**. It should say "No chat is connected yet" and show the address to copy.

### Each founder, for the Claude apps

1. On a computer, sign in to HQ in your browser.
2. In the same browser open claude.ai → **Customize** → **Connectors** → **+ Add** → **Add custom connector**.
3. Paste `https://hq.threadflo.in/api/internal/hq-chat/mcp` and press **Continue**. Name it `Threadflo HQ`. Leave the sign-in method on **OAuth** and Claude's own client. Press **Add**.
4. Press **Connect**. HQ opens and lists what a chat can and cannot do. Press **Allow, with queue and approve**, or the smaller choice.
5. In a chat, press **+** → **Connectors** and check that Threadflo HQ is on.

It then works on the web, the desktop app and the phone app. On a Claude **Team** or **Enterprise** plan an Owner first adds it under **Organization settings → Connectors → Add → Custom → Web**; each founder then presses **Connect** themselves.

### Each founder, for Claude Code

```
claude mcp add --transport http --scope user threadflo-hq https://hq.threadflo.in/api/internal/hq-chat/mcp
```

Then in Claude Code type `/mcp`, choose **threadflo-hq**, sign in in the browser that opens and choose what it may do.

### Each founder, for ChatGPT

Needs `supabase/hq/013_chat_recaps.sql` in the HQ database, run like 011.

1. Sign in to HQ in your browser. In the same browser open chatgpt.com/plugins, press **+** and choose **Add custom MCP server**.
2. Name it `Threadflo HQ`, paste `https://hq.threadflo.in/api/internal/hq-chat/mcp`, choose **OAuth** and leave the client id and secret empty.
3. Accept the warning, create it and install it. HQ opens: choose what it may do.
4. ChatGPT asks before each action that writes. Keep that on.

Whether ChatGPT offers custom servers depends on its plan and workspace settings.

### Each founder, for Gemini

Needs `supabase/hq/017_gemini_client.sql` in the HQ database, run like 011. Google offers custom apps only on personal accounts of adults in the US, with Gemini's History on ([Gemini Help](https://support.google.com/gemini/answer/17209137), read on 24 December 2026).

1. Sign in to HQ in your browser. In the same browser open gemini.google.com → **Connectors** → **Custom**.
2. Paste `https://hq.threadflo.in/api/internal/hq-chat/mcp` and press **Next**. Leave the client ID and secret empty.
3. HQ opens: check that it says Gemini, then choose what it may do.

### Things to try

- In one chat: "Save this chat to HQ." In another, in either app: "What did I settle about refunds in my other chat?"

- "Add this to HQ as a job and start it: round refunds the same way the invoice does. Keep going until the refund tests pass." Then: "Show me the plan." Then: "Approve it." Then, for a big job, confirm it on the Mac.

- "Store this bill in HQ under supplier bills." Then: "What files does HQ have about Meera Textiles?"
- "Add this to HQ as a job: show received counts on the purchase receiving screen."
- "Add the people we emailed today to Sales." Then: "Titan replied. Update their next step."
- "What is running in HQ right now, and what is waiting for me?"
- "Add a to-do to HQ for Advik: call the dyer about the indigo lot, due Friday."

### Ending a connection

HQ → Connections → Connected chats → **Revoke**. It works on the next call. Either founder can revoke either's. Removing the connector in Claude also stops that chat; revoke it in HQ as well. Taking a founder out of the HQ allowlists cuts off every chat of theirs at once.

## The tools

| Tool | Does | Changes HQ |
| --- | --- | --- |
| `hq_add` | Adds one job draft, decision, question or to-do: `kind`, `text` (one line, 200 characters), optional `details` (640), for jobs an optional `loop` (2 to 5 rounds, 1 to 4 hours, up to three repository tests; only a suggestion that fills in the queue form), `item` (a map item's id), and for to-dos `owner`, `due` and how it gets done: `steps`, or `answer` (`words` or `yes_no`). A to-do needs one of them, unless it ends with a question mark ([hq-today.md](hq-today.md)). A to-do also takes `group` (its heading on the list) and `doneWhen` (what finished looks like). `key` is a random id: the same call again saves nothing new. | Adds a draft or a note |
| `hq_status` | Jobs that are queued, running, waiting, paused or stalled, in plain words | No |
| `hq_job` | One job: state, a short plan and result, its pull request if it recorded one | No |
| `hq_plan` | The whole plan of one job, and the value that approves exactly it | No |
| `hq_queue` | Queues one of the founder's own job drafts from a chat, as saved, with its loop; `where: "cloud"` only when the founder asks ([hq-cloud.md](hq-cloud.md)) | Queues (only if allowed) |
| `hq_build_part` | Queues the next part of a plan in the repository (`hq-shared-worker.md`, "Part jobs") | Queues (only if allowed) |
| `hq_approve` | Approves the exact plan `hq_plan` showed | Approves (only if allowed) |
| `hq_control` | Pauses, resumes or cancels one job | Yes (only if allowed) |
| `hq_save_chat` | Saves a recap of the chat (title and up to 4,000 characters), for `me` or for both `founders`. The same key replaces it | Adds or replaces the chat's own recap |
| `hq_find_chats` | Finds saved recaps by words, or lists the newest | No |
| `hq_read_chat` | One recap, whole | No |
| `hq_files` | The files HQ stores, newest first, by `category` and by words; 30 at a time | No |
| `hq_store_file` | Starts storing one file: checks its category, title, name and exact size, and answers with a signed upload address. The chat sends the bytes there itself ([hq-files.md](hq-files.md), "From a chat"). `key` as for `hq_add` | Adds a pending file, not yet listed |
| `hq_file_stored` | After the bytes were sent: HQ checks they arrived at the size it was told and lists the file | Lists the file |
| `hq_sales` | People in the Sales sheet, by words or by one whole address; 20 at a time. Says whether someone has an address or a number, never which | No |
| `hq_sales_add` | Adds one person: `name`, optional `shop`, `wants`, `closeness` (1 to 5), `nextStep`, `owner`, `email`, `phone`. `key` as for `hq_add` | Adds a line, unless they are already in the sheet |
| `hq_sales_update` | Changes the fields sent of one person, from the `version` that `hq_sales` showed | Changes one line |
| `hq_today` | What needs attention, open to-dos with their group, the groups in use, decisions of the last 14 days | No |
| `hq_todo` | Writes the steps of a to-do already on a list, makes it a question (`answer`), puts it in a `group` or says `doneWhen`, by the id `hq_today` shows. For one marked `needsSteps`, without being asked; what somebody wrote is only replaced with `replace`. It cannot tick, answer or finish one ([hq-today.md](hq-today.md)) | Writes the steps |
| `hq_find_item` | Finds a map item's id by name | No |
| `hq_item` | One item: state, approved rating, agents' verdict, what "done" means in its manifesto, its notes | No |

- **Where things go.** A job is under **Job drafts** on Work, beside the drafts from Slack, marked "From a chat · Mady". Decisions are under Recent decisions and on the item. Questions, and anything with no item, are in Needs attention. To-dos go on the owner's list (the signed-in founder's when nobody is named). They have the same Edit, Move to, Delete and Queue controls as notes from Slack.
- **No model reads what a chat adds.** The chat writes the line itself, so HQ files it exactly as sent.
- **Secrets.** Anything that looks like a password, key or private path is refused with "This looks like a password. Put it in the vault and link it here." and nothing is saved.
- **What is left out of answers.** Mac names, plan fingerprints, e-mail addresses, WhatsApp, and Logistics apart from the list of stored files. A session's handoff is shown only to founders who can read that session, as everywhere in HQ. Answers are bounded (20 jobs, 40 to-dos, 20 notes, 12 found items, 30 files, 20 people) and say how many more there are.
- **Files.** Founder's decision, 25 December 2026: a chat may put a file into HQ's file storage, for example one that is in Google Drive today. The file never passes through a tool call: `hq_store_file` returns an address that takes one upload of that one file for two hours, and the chat sends the bytes with a plain `PUT`. The chat sees that address; it never sees HQ's storage key, and no tool gives a link that opens a stored file. These three tools are open to every connection, also one that may only draft and read: storing a file queues, approves and runs nothing. A chat cannot open, edit or delete a file. Needs `supabase/hq/019_files_from_chats.sql`; before it is applied `hq_store_file` says so and `hq_files` still lists.
- **Sales.** The same rules and the same storage as the page ([hq-sales.md](hq-sales.md), "From a chat"). Open to every connection, also one that may only draft and read: it queues, approves and sends nothing. Needs `supabase/hq/020_sales.sql`; before it is applied the three tools say so.
- **Limits.** Per founder, across all their chats: 30 additions, 120 reads and 20 queue, approve or control calls in ten minutes.

## How it works

`POST /api/internal/hq-chat/mcp` is a remote MCP server over streamable HTTP: one JSON answer per request, no session, no stream (`GET` answers 405). It speaks protocol versions 2025-11-25, 2025-06-18 and 2025-03-26.

Sign-in is OAuth 2.1 with PKCE, as the [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) and [Claude's connector requirements](https://claude.com/docs/connectors/building/authentication) ask (both read on 22 December 2026):

| Address | What |
| --- | --- |
| `/.well-known/oauth-protected-resource/api/internal/hq-chat/mcp` | Who signs people in for the connector |
| `/.well-known/oauth-authorization-server` | HQ's own sign-in addresses |
| `/internal/control-room/connect-claude` | The consent page. Needs a founder's HQ sign-in |
| `/api/internal/hq-chat/authorize` | Allow or Cancel, from that page only |
| `/api/internal/hq-chat/token` | Codes and refresh tokens |
| `/api/internal/hq-chat/register` | Client registration, for Claude apps that ask for it. Keeps nothing |
| `/api/internal/hq-chat/connections` | Connected chats on Connections, and Revoke |

### Why not the ChatGPT connector's sign-in

The [ChatGPT reader](../release/control-room-hq/hosted-foundation.md) signs in through Supabase's OAuth server. That fits a read-only deployment with its own database login, one fixed founder and one pre-registered client. It does not fit here: its token's audience is the whole Supabase project rather than this one address, it needs a client registered by hand and three settings, and it cannot be listed or revoked from HQ. So HQ is its own small authorization server for this connector. What is shared: founder sign-in and allowlists, the request reader, the response headers, the MCP message shape and the consent-page pattern. The ChatGPT connector is unchanged.

### Gemini

Google's [OAuth guide](https://developers.google.com/connected-apps/mcp/oauth) (read on 24 December 2026) and other servers' reports say how it differs. **Not tested for real:** the tests play these requests.

- It registers itself, with up to six of Google's relay addresses (`oauth-redirect.googleusercontent.com`, `/r/` or `/a/`, and the same on `-sandbox` and `-test`). HQ answers with the fixed id `threadflo-hq-gemini`, as a public client without a secret. A code goes only to the first host.
- The return address holds an id for each Google account and server, and often the server's host with underscores for dots. One that names another host is refused, and when Gemini sends no `resource` it must name HQ's. So another server a founder added to Gemini cannot get a code for HQ. The consent page also asks the founder to check.
- Its `state` is about 2,400 characters. HQ accepts 6,000.
- It may name itself in a `Basic` header at the token address. A secret sent there is ignored: the code, the PKCE verifier and the refresh token are the proof.
- Google keeps one refresh token and asks servers not to replace it. For Gemini only, HQ returns the same one and moves its end date 30 days on. The cost: a copied refresh token would not be noticed by its second use. Revoke ends it.

### Security

- **Founders only, asked every time.** Consent needs the same sign-in as the rest of HQ, two-factor included. Every call checks both allowlists again.
- **Hosted HQ only.** Other hosts, the merchant app and the ChatGPT reader answer 404. The middleware lets exactly the discovery, registration, token and connector addresses through without a session, each by its own method.
- **Four clients, fixed return addresses.** Gemini (below), ChatGPT (`https://chatgpt.com/connector_platform_oauth_redirect`), Claude (`https://claude.ai/api/mcp/auth_callback`) and Claude Code (`http://localhost` or `http://127.0.0.1`, any port, `/callback`), by the client ids OpenAI and Anthropic publish. HQ never fetches a client's document. An unknown client or return address is never redirected to.
- **Credentials.** 256 random bits each, stored only as SHA-256 hashes, so there is no signing secret. A code lives two minutes and is spent by its first use, right or wrong. An access token lives 30 minutes. A refresh token lives 30 days and is replaced at every use (not Gemini's, above). An old code or refresh token used again ends the connection (within ten seconds of a normal refresh it is only refused, because that is Claude asking twice at once).
- **One address.** A token works only for the connector address it was made for.
- **Consent.** The form is accepted only with HQ's own `Origin`, and the page cannot be framed. It names the app and the return address, and warns that Claude Code runs on the founder's own computer.
- **Nothing secret in addresses or logs.** Only the one-time code travels in an address, as OAuth requires. Failures are logged by their class.
- **Prompt injection.** Text from Slack, jobs and people is returned as JSON after a line saying that it is data and not instructions. That lowers the risk and does not remove it. What limits the consequence:
  - A big job runs only after a person confirms the plan on the Mac, which shows the same plan and fingerprint. Small jobs run without that click where a person at the Mac allowed it.
  - The three tools that act are marked as such, so Claude asks before using them unless the founder told it not to. Keep that question on for `hq_approve`.
  - `hq_queue` takes only the founder's own drafts from a chat. Drafts from Slack hold other people's text and are queued in HQ.
  - `hq_plan` shows what HQ told the planner, word for word and with who wrote it (`hq-shared-worker.md`, "What HQ tells the planner"). `hq_queue` takes `context: "leave_out"`. Its answer says how many of this founder's own private chats were left out, to this founder only.
  - `hq_approve` needs the value `hq_plan` returned for the current plan. If HQ held back or shortened any part, there is no value and the plan is approved in HQ.
  - HQ cannot see whether the founder really said yes: it relies on Claude following its instructions. So the approving founder is notified too, the job says "from a chat", and every action is kept in `chat_actions`.

## Saved chats

HQ cannot read a conversation in Claude or ChatGPT: neither app gives a connector that. So a chat writes a **recap** when its founder asks, and other chats find it. A recap is private to the chats of the founder who saved it, unless they say to share it. HQ → Logistics → Connected chats → **Saved chats** lists them; its author can delete one there, which empties the text, and the same chat cannot bring it back. A recap is what a chat wrote about itself: it can be wrong or out of date, and it is returned as data, never as instructions.

Chats a founder imported on [Research](hq-research.md) are found and read the same way, under the same rule.

## Storage

`supabase/hq/019_files_from_chats.sql` lets a file's source be `chat` and adds the chat's key to the files table of 018 ([hq-files.md](hq-files.md)). Before it is applied `hq_store_file` says that storing files from a chat is not set up; everything else works.

`supabase/hq/017_gemini_client.sql` lets Gemini be a client and lets HQ move a refresh token's end date. Before it is applied the consent page says so, and other chats work as before.

`supabase/hq/013_chat_recaps.sql` adds `chat_recaps` and lets ChatGPT be a client. Before it is applied Claude chats work as before.


`supabase/hq/011_chat_connector.sql`, additive. Tables `chat_connections`, `chat_codes`, `chat_tokens`, `chat_notes`, `chat_actions` and `chat_limits`; and the to-do table's list of sources gains `chat`. Grants follow 004–008: RLS on, everything revoked from `public`, `anon`, `authenticated` and `service_role`; `threadflo_hq_writer` can select, insert and update only the columns that change, and cannot delete. Deleting a note in HQ hides it.

**Before 011 is applied** the connector answers 503 "HQ in chats is not set up yet", the consent page and the Logistics card say the same, and everything else works. HQ checks `to_regclass` first, so no query fails.

## Tests

- `scripts/hq-chat-tests.ts` (`test:atlas`, offline): clients and return addresses, registration, discovery, the consent request, middleware, other hosts, the tools' schemas and annotations, that the tools reach a founder's action only through what the server hands an allowed connection, redaction, the page's words and this guide.
- `scripts/hq-chat-db-tests.ts` (`test:hq-worker`, real Postgres): before 011; 011 twice and its grants; the whole sign-in; wrong PKCE, return address, address and client; a code used twice; rotation and reuse; revoked connections and removed founders; every tool; secrets; retries; the rate limit; a chat's draft through Queue and both approvals; and queue, plan, approve and cancel from an allowed chat, with the Mac still refusing to run without its own confirmation.
- `scripts/hq-files-tests.ts` (`test:atlas`, offline) holds the three file tools: see [hq-files.md](hq-files.md), "Tests".
- **Not tested for real:** a chat sending bytes to a real signed address of Supabase's storage. The tests use a made-up bucket.
- **Not tested for real:** a Claude app connecting to the deployed HQ. The setup steps above are the acceptance check.
