# HQ files

Founder's decision (Maadhavan), 25 December 2026: **HQ stores files.** A founder adds a file in HQ under Logistics → Documents, or posts it in the founders' Slack channel and tells HQ to store it. Every file is filed under a category.

Second decision (Maadhavan), the same day: **HQ may store files of any kind, and a founder's connected chat may put a file into HQ**, for example one that is in Google Drive today. See "From a chat" below.

**What this reverses.** Until now HQ kept no file at all. Logistics said "Documents are links only" ([hq-logistics.md](hq-logistics.md)), migration 007 says "Documents are links only, never files", and Slack said "Files are not kept" ([hq-slack.md](hq-slack.md)). The reason was that bills and screenshots show suppliers' and customers' names, GSTINs and prices. The founders now accept that HQ holds these, and this page says how they are protected. Two older rules stay exactly as they were:

- **HQ never stores a secret.** A file's title, note and name pass the same screen as every Logistics field (`looksSecret`). HQ does not read inside a file, so do not upload a file that holds passwords or keys: those belong in the vault.
- **A picture given to HQ for a job is still never kept** ([hq-slack.md](hq-slack.md), "Pictures"). Only a message that asks HQ to store its files stores them.

Links to documents kept elsewhere (Google Drive) keep working, in the same list.

## Categories

One list (`fileCategories` in `lib/living-map/hq-files-view.ts`), used by the page, the server, Slack and the database:

| Id | Name |
| --- | --- |
| `supplier-bills` | Supplier bills |
| `sales-documents` | Sales invoices and orders |
| `job-work` | Job work slips |
| `product-photos` | Product photos |
| `stock-reports` | Stock registers and reports |
| `merchant-notes` | Merchant notes and research |
| `company` | Company and legal |
| `pitch` | Pitch and investors |
| `screens` | Screenshots and designs |
| `other` | Other |

A file can also belong to one map item (`component`). Slack sets it when the message names an item; the page keeps it but has no picker for it yet.

## Limits

- 50 MB a file. Any kind of file.
- Title 120 characters, note 240, file name 200.
- At most 10 files from one Slack message.
- HQ records a file's type from its name, from a short list of types that cannot run in a browser (PDF, pictures, spreadsheets, documents, slides, CSV, text, zip, sound and video). Anything else, an HTML page or an SVG among them, is recorded as plain bytes. Every file is **downloaded**, never shown inside HQ, so an uploaded page cannot run with a founder's HQ session.
- A phone camera's file name ("IMG_4821.jpg") looks like a password to the secret screen. HQ does not refuse such a file: it keeps the title as the file's name instead.

## Privacy

- **A private bucket.** The bytes are in Supabase file storage, in the bucket `hq-files`, which is not public: no address of a file works on its own. They are never in the HQ database and never in the repository.
- **Founders only.** The list, the uploads and the links come from `/api/internal/hq-worker/files`, which answers founders on the hosted HQ and nobody else (404), like the rest of the founder API.
- **60-second links.** Opening a file asks HQ for a link that works for 60 seconds and downloads that one file. Anyone who has the link during those 60 seconds can use it, so do not paste one anywhere.
- **Uploads go straight to the storage.** HQ answers with a signed address that takes one upload to one place HQ chose; the browser sends the file there. The file never passes through HQ's own server, and HQ lists it only after it has checked that it arrived at the size it was told.
- **Deleting removes the bytes.** Delete takes the file out of the bucket first and then hides its row. The row stays in the database with who deleted it and when; the file itself is gone and cannot be brought back from HQ.
- **The storage key is a server-side secret.** `THREADFLO_HQ_FILES_KEY` is sent to the one configured Supabase address and nowhere else, is never logged, never shown and never sent to a browser. It is a powerful key: it can read and delete everything in that Supabase project's file storage, and a Supabase secret key can also manage that project's sign-in users. Keep it only in Vercel and the vault. `THREADFLO_HQ_FILES_URL` may never be a merchant project. Maadhavan decided on 25 December 2026 to keep the bucket in the HQ project itself, not a separate one, and accepted that this key can therefore reach the rest of that project.
- **Slack.** A file posted in the channel can be seen by everyone in the Slack workspace, before and after HQ stores it. Deleting it in HQ does not delete it in Slack.
- HQ logs a failure by its kind only: never a file's name, title or address.

## In HQ

Logistics → **Contacts & docs** → **Documents** (`app/internal/control-room/map/logistics-files.tsx`). Links and stored files are in one list, with a chip for each category that has something in it.

- **Upload file**: pick the file, pick the category, check the title (it starts as the file's name) and add a note if it helps. The button shows how far the upload is.
- Each stored file shows its title, category, size, who added it and when, and whether it came from Slack, from a chat or was uploaded in HQ, with **Open**, **Edit** and **Delete**.
- **Edit** changes the title, note and category. An edit or delete made on an older copy is refused, so one founder never silently overwrites the other. Changing the category does not move the bytes.

## From Slack

Post one or more files in the founders' channel, mention HQ, and start with **store** or **save**:

> @Threadflo HQ store Meera Textiles bill for November

HQ stores the files and starts no task. Any other words are a task, exactly as before ([hq-slack.md](hq-slack.md), "Tasks" and "Pictures").

- **Category.** A category named outright wins: its id (`supplier-bills`), its full name ("Company and legal"), or a one-word one after "as", "under" or "in" ("under pitch"). Otherwise everyday words decide, in this order: screenshot or figma → Screenshots and designs; supplier, vendor or "purchase order" → Supplier bills; sale or order → Sales invoices and orders; job, karigar or slip → Job work slips; bill or invoice → Supplier bills; photo or picture → Product photos; stock, register or report → Stock registers and reports; pitch, deck or investor → Pitch and investors; design → Screenshots and designs; note, research or questionnaire → Merchant notes and research; legal, agreement, contract or registration → Company and legal. Anything else is Other. Change it in HQ if HQ guessed wrong.
- **Title.** Your words after the first one, else the file's name. With several files the file's name is added.
- **Who.** Only a founder in `THREADFLO_HQ_SLACK_FOUNDERS` whose HQ account is known (`THREADFLO_HQ_FOUNDER_LABELS`). The file is recorded as added by that founder, with the Slack message's link.
- **One reply in the thread**: what was stored and under which category, with a link to Documents in HQ, or in plain words why a file was not stored (larger than 50 MB, storage not set up, the Slack scope is missing, Slack would not hand it over).
- **Once.** Slack sends an event again when it thinks it was missed. HQ acts on a message once (the event id), and the database refuses a second row for the same Slack file.
- **How HQ reads the file.** `files.info`, then the file from `files.slack.com`, with the bot token, to those two addresses only and without following a redirect: the same rule as a picture for a job. The file must be kept by Slack itself and be in the founders' channel, and what arrives must be exactly as large as Slack says.
- **Time.** HQ answers Slack first and then does the work, within about 45 seconds for one message. A file it did not get to is named in the reply: post it again on its own.

## From a chat

A founder's connected Claude, ChatGPT or Gemini chat ([hq-chat-connector.md](hq-chat-connector.md)) can list the stored files and store a new one, when the founder asks. Three tools, open to every connection, also one that may only draft and read. Storing a file queues, approves and runs nothing.

- `hq_files` lists what is stored, newest first: id, category, title, note, map item, file name, size, where it came from (HQ, Slack or a chat), who added it and when. Optional `category` and `query` (every word must be in the title, the note or the file name). Thirty at a time, with a count of the rest. It gives no link that opens a file.
- `hq_store_file` starts an upload: `key`, `category`, `title`, optional `note`, optional `item`, `name`, `bytes` (the exact size), optional `mime`. The same checks as the page: 50 MB, the secret screen on the title and the note, the same type and place rules. It answers with the file's id and a **signed upload address**.
- `hq_file_stored` takes that id after the bytes were sent. HQ checks for itself that the object is there and exactly as large as it was told, and only then lists the file. If nothing arrived it says so; if the size differs it removes what arrived and keeps nothing.

**The file never passes through the tool call.** The chat sends the bytes to the signed address itself, the way the page's browser does:

```
curl --fail -X PUT -H 'content-type: <the type HQ answered with>' -H 'x-upsert: false' --data-binary @<the file> '<upload.url>'
```

The body is the file's bytes as they are: not a form, not base64. `hq_store_file` returns this line with the type and the address filled in.

What a founder should know about the signed address:

- **The chat sees it.** It is in the tool's answer, so the chat app's company and anything that reads that chat can see it too. HQ's storage key is never sent.
- **It is short-lived.** The storage accepts an upload there for two hours. HQ cannot shorten that.
- **It is good for one object.** It takes one upload to the one place HQ chose (`<category>/<year>/<id>-<safe name>`) and never replaces what is there. It cannot read, list or delete anything.
- So the most someone holding it can do is put the wrong bytes in that one place before the chat does. HQ then lists the file only if the size is exactly what the chat said, and a founder can delete it in HQ.
- **The key.** `key` is the chat's own random id for the file. The same key with the same fields answers with the same pending upload and adds no second row. A key used for a different file is refused. A key is never used twice, also after its file was refused or deleted.
- A chat can only store a file it can reach and send itself. A chat without a way to make an HTTP request (most phone chats) cannot send the bytes: upload the file in HQ instead.
- The file is recorded as added by the connected founder, with source `chat`; Documents says "From a chat".
- Counted with the chat's other calls: listing is a read, starting and confirming are additions (30 additions and 120 reads in ten minutes for each founder).

A chat cannot open, edit or delete a stored file. HQ does not read inside a file, so the rule stays: never store a file that holds passwords or keys.

## Setting it up

A founder does these once. Until then HQ says "File storage isn't set up on this HQ yet" and exactly what is missing, and the rest of Logistics works as before.

1. **Run the migration.** Take a manual backup first. In Supabase → the HQ project → SQL Editor, run `supabase/hq/018_files.sql`. It adds one table and creates the bucket. It is safe to run twice.
2. **Check the bucket.** Supabase → Storage → `hq-files` must exist and must **not** be marked Public. If it is missing, create it by hand: name `hq-files`, Public off, file size limit 50 MB.
3. **Add two settings in Vercel** → `threadflo-hq` → Settings → Environment Variables, with **Preview** ticked (not Production):
   - `THREADFLO_HQ_FILES_URL`: the project's address, `https://<project>.supabase.co`, with nothing after it.
   - `THREADFLO_HQ_FILES_KEY`: a secret key of that project (Supabase → Project Settings → API keys → Secret keys; make one named "HQ files"). Mark it Sensitive. Never put it in Slack, a chat or HQ.
   - Only if the bucket has another name: `THREADFLO_HQ_FILES_BUCKET`.
4. **Redeploy HQ**, then open Logistics → Keys & settings: the group **Files** should say Set for both.
5. **For chats**, run `supabase/hq/019_files_from_chats.sql` the same way, after 018. It adds one column (`chat_key`) and lets a file's source be `chat`. It is safe to run twice and safe on a table that already holds files. Until it is run a chat is told "Storing files from a chat isn’t set up on this HQ yet"; `hq_files`, the page and Slack work without it.
6. **Slack** needs the scope `files:read`, which the HQ app already has for pictures ([hq-slack.md](hq-slack.md), "Pictures"). Nothing new to install.

## Storage and API

`supabase/hq/018_files.sql`: table `threadflo_hq.files` (id, category, title, note, component, name, mime, bytes, sha256, path, source `hq` or `slack`, slack_file, slack_permalink, state `pending` or `stored`, who made, changed and deleted it and when). Same grants as 007: RLS on, everything revoked from `public`, `anon`, `authenticated` and `service_role`; `threadflo_hq_writer` can select, insert and update the editable columns only, and cannot delete. A file's place in the bucket is `<category>/<year>/<id>-<safe name>`, made by HQ; nothing the browser sends is part of it except the cleaned name.

`supabase/hq/019_files_from_chats.sql`: column `chat_key` (the chat's id for the file, 8 to 100 letters, digits, `-` or `_`), one row for each founder and key, `source` may also be `chat`, and a row has a key exactly when its source is `chat`. 018's rule that a Slack file, and only a Slack file, has Slack's id is unchanged. The grants are 018's: the app cannot change a row's key or source. HQ asks `information_schema` once whether the column exists before it names it, so nothing fails before 019.

`/api/internal/hq-worker/files`, founders only, same-origin JSON, at most 16 KiB:

- `GET` → `{ state: "ready" | "unstored" | "unset" | "unavailable", missing, problem, files }`.
- `POST { action: "start", fields: { category, title, note, component, name, bytes, type } }` → `{ id, upload: { url, method, headers } }`. The row is `pending` and not listed.
- `POST { action: "finish", id }`: HQ checks the object is there and as large as it was told, then lists it. Otherwise the object is removed and the upload refused.
- `POST { action: "open", id }` → `{ url, seconds: 60 }`.
- `POST { action: "save", id, since, fields: { category, title, note, component } }` and `POST { action: "delete", id, since }`.
- A chat uses none of these addresses: its three tools call the same functions (`startChatUpload`, `finishUpload`, `filesView`) from the connector. Two more refusals exist only there: `chats_unstored` (019 is not applied) and `key_used`.
- Refusals: `invalid_command`, `private_text` (400), `too_big` (413), `unknown_file` (404), `file_changed`, `upload_missing`, `size_mismatch` (409), `files_unstored`, `files_unset`, `storage_failed` (503).

Code: `lib/living-map/hq-files-view.ts` (pure rules, safe for the browser), `hq-files-storage.ts` (the storage's REST API with `fetch`), `hq-files.ts` (the database), `hq-files-slack.ts` (Slack), and the three tools in `hq-chat-tools.ts`.

## Tests

- `scripts/hq-files-tests.ts` in `test:atlas`, offline: fields and the secret screen, categories, where a file goes, types, the storage calls and that they go to the configured project only, upload start and finish, stale edits, delete order, founder-only API, what HQ says when it is not set up. From a chat: the three tools' schemas, the signed address and nothing else of the storage in an answer, the same key twice, the two ways a confirmation fails, the secret screen, read and add limits, the list's filters and its cap, and what a chat is told before 019, before 018 and without the settings.
- `scripts/hq-slack-tests.ts`: the four words, the category, the title, ten files at most, once only, and that any other message is still a task.
- `scripts/hq-worker-tests.ts` (`test:hq-worker`, real Postgres): before 018 nothing fails, 018 twice, the bucket, grants, add, edit, stale edit, delete; then 019 twice on the table with its rows, its checks and grants, and a file from a chat. `scripts/hq-chat-db-tests.ts` stores a file through the connector's own address.

## Not covered

- Searching inside files, previews and thumbnails. HQ does not read what is in a file.
- A virus scan. Open only files a founder added.
- Cleaning up an upload that was started and never finished: its row stays `pending` and is never listed, and a half-sent object may stay in the bucket.
- Bringing back a deleted file. Supabase Free has no storage backup: a file HQ holds is not a backup of anything.
- A map-item picker on the page; folders inside a category; moving the bytes when the category changes.
- Files in Slack direct messages or private channels, files kept outside Slack (a Google Drive link shared in Slack), and deleting in Slack what was deleted in HQ.
- Agents reading stored files. No job, plan or model is given a stored file. A chat sees the list, never what is in a file, and gets no link that opens one.
- Moving a whole Google Drive folder in one go. A chat stores one file with each call, and only a file it can fetch and send itself.
- A shorter life for the signed upload address: the storage fixes it at two hours.
- More than 50 MB a file, and more than 10 files or about 45 seconds of work for one Slack message.
