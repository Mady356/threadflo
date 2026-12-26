# Research in HQ

Founders' decision, 23 December 2026. **Research** is the fifth place in HQ: what the founders' Claude and ChatGPT chats settled about Threadflo, by topic. Figma page 13, frames 100 (Research), 101 (Choose chats) and 102 (One entry).

HQ cannot read a chat in Claude or ChatGPT: no app gives an outsider that for an ordinary account. Recaps get in two ways: a connected chat saves one ([hq-chat-connector.md](hq-chat-connector.md)), or a founder imports from an export here.

## Adding chats

1. **Choose files.** A Claude or ChatGPT export (ZIP or `conversations.json`, also split over several files), or Claude Code `.jsonl` session files. A worker in the founder's browser reads them (`lib/living-map/hq-research-import.ts`). **The file is never uploaded.**
2. **Choose chats.** Chats that look related are listed first, with the words that matched. "threadflo" alone is enough; otherwise two different trade or product words in the title, or three anywhere. Map item names count when they have two words or more. The founder can search every title and tick others, at most 30 at a time.
3. **Recaps.** On the button, the text of the ticked chats goes to HQ one at a time, and the model HQ already uses for Slack notes (Vercel AI Gateway, `THREADFLO_HQ_SLACK_MODEL`) writes a draft. The text is never stored or logged. The founder reads, changes, saves or drops each draft. Without the model, or by choice, the founder writes the recap.

**Screening**, in the browser and again on the server: lines that look like a password, key or private path are taken out, and e-mail addresses and phone numbers are replaced. Names and other private details are not recognised, and the page says so. At most 24,000 characters of a chat are sent: its start and its end.

**Limits:** 60 drafts and 10 comparisons an hour for each founder; 200 files, 1.5 GB of unpacked text and 20,000 chats an import.

## What is assumed about the formats

The export formats are not specified by either company. These are read tolerantly, from descriptions by others and not from a real export of ours:

| Export | Assumed |
| --- | --- |
| ChatGPT | A list of chats with `id`, `title`, `create_time`, `update_time` (Unix seconds), `mapping` (a tree of messages with `parent`) and `current_node`. The branch from `current_node` back is read. Hidden, system and tool messages, code and images are left out |
| Claude | A list of chats with `uuid`, `name`, `created_at`, `updated_at` and `chat_messages`, each with `sender` (`human`, `assistant`) and `text` or `content` blocks. Thinking, tools and attachments are left out |
| Claude Code | One JSON record a line with `type`, `sessionId`, `timestamp` and `message.content`. Side chains, meta records and tool results are left out |

In a ZIP only files named `conversations….json` or ending in `.jsonl` are read. A ZIP over 4 GB has to be unzipped first.

## Entries

Title, app, date, topic, optional map item, summary, decisions, ideas and open questions. **Private to its author and their connected chats** until they share it. Only the author can edit, share or delete it. Deleting empties the words. Importing the same chat again replaces its recap.

**A shared entry can reach a job.** When a job about the same map item is queued, HQ gives its planner up to two shared entries and their decisions. Private ones never go into a job.

**Check for disagreements** compares the newest 40 recaps this founder can read, private ones included, through the same model. The answer is a list of suggestions with both sources. It is not stored, so it cannot carry a private recap to the other founder.

Recap text is data everywhere: shown as plain text, passed to the model between markers, and returned to chats after the line saying that it is not instructions.

## Questions

Decided by Maadhavan, 25 December 2026 (Figma page 13, frames 114 and 115). On top of Research a founder can **ask HQ anything about Threadflo**, an idea or a scenario, and HQ draws it:

- **What it would touch.** The question, then each part of the Map (App, Intelligence, Agents, Technologies, Integrations) that has a touched item, then the items, each with why, its approved rating and "Could break". An item opens its page on the Map.
- **What might break, and how to fix it**, marked "Suggested by HQ".
- **Reason further.** A follow-up or another scenario is answered, and any item or break it reveals is added to the picture. At most 20 follow-ups a question.
- **Status.** Exploring, Ready to decide, Decided (with the decision in the founder's own words) or Parked. The list is sorted by what each question touches first; one that touches nothing is under "Not sorted yet".

**Both founders see every question.** These are HQ's own pages, not a private chat; recaps keep their own rule above.

**What the model is given:** the question, and for every map item its id, name, part of the map and the first sentence of its readme's purpose (`mapItems`). For a follow-up, also what was worked out so far and the last six follow-ups. It is told that it has not run the app and cannot see the code, and to invent nothing. Its answer is kept only where it is well formed and names an item HQ gave it (`readDrawing`); e-mail addresses, numbers and anything like a key are taken out. **Every answer is a suggestion**, and the page says so.

**Limits:** 40 drawings and follow-ups an hour for each founder; 12 items and 12 breaks a question.

**A decision is saved on every item the question touches**, as a decision note beside the ones chats and Slack save (`chat_notes`, with no chat connection). So the item's page shows it, and a job about that item is told it. Opening the question again, deciding again or removing it takes the earlier notes back. A decision longer than 200 characters is cut in the note's line and kept whole in its detail.

**Start work.** Each touched item has "Start work": the same form as Work → New work, with the item chosen and the words filled in from the decision (or the question) and that item's risk and fix. The founder changes them first. It queues an ordinary job, planned before anything is built.

**One list.** Research has four tabs: Active, Decided, Parked and All chats. All chats is the full list of recaps with its search, filters and the check for disagreements; it is not repeated below the tabs. A chat's recap also shows under Active for two weeks after the chat, under the map item its recap names, or under "Not sorted yet" with "Choose what it is about" when it names none. Opening it opens the recap, where its item can be changed. A recap HQ drafts gets its item from the model; one a connected chat saved has the item that chat gave it. HQ does not sort a recap again by itself.

Setting it up: run `supabase/hq/021_research_questions.sql` in the `threadflo-hq` database. Until then the box says "not set up yet" and the rest of Research works as before. It uses the AI credit HQ already uses.

Code: `lib/living-map/hq-research-questions-view.ts` (rules), `hq-research-questions.ts` (storage and the model), `app/internal/control-room/map/research-questions.tsx`. Tests: `scripts/hq-research-questions-tests.ts` and `scripts/hq-research-questions-db-tests.ts` (real Postgres, with a stand-in for the model). Not tried with the real model yet.

## Setting it up

1. Run `supabase/hq/014_research.sql` in the HQ Supabase project, after 013. It adds `research_entries` and `research_limits`, and nothing else.
2. No new setting. The model needs what Slack notes need: `AI_GATEWAY_API_KEY` or Vercel's own token, in Preview.

Before 014 the page shows what connected chats saved and says that adding is not set up.

## Tests

`scripts/hq-research-tests.ts` (`test:atlas`) and `scripts/hq-research-db-tests.ts` (`test:hq-worker`). Not tested: a real export of either app, and the real model.
