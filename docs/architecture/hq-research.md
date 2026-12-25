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

## Setting it up

1. Run `supabase/hq/014_research.sql` in the HQ Supabase project, after 013. It adds `research_entries` and `research_limits`, and nothing else.
2. No new setting. The model needs what Slack notes need: `AI_GATEWAY_API_KEY` or Vercel's own token, in Preview.

Before 014 the page shows what connected chats saved and says that adding is not set up.

## Tests

`scripts/hq-research-tests.ts` (`test:atlas`) and `scripts/hq-research-db-tests.ts` (`test:hq-worker`). Not tested: a real export of either app, and the real model.
