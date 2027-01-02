# One Threadflo HQ

Founder decisions, 18 December 2026. Figma page **13 · Threadflo HQ · One HQ (source of truth)** in file `ma4D4N0ZqiLaChtxI3g50W` is the design source of truth ([page 13](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=142-102)). Code follows Figma. Change Figma first.

## Why

Two HQs existed and did not sync: the repository HQ (Vercel project `threadflo-hq`, Supabase ledger, founder sign-in) and a ChatGPT Site (`threadflo-hq.advikharlalka.chatgpt.site`, version 17, Cloudflare D1). The founders want one. The repository HQ is the base because it owns sign-in and the shared ledger. The Site contributes its map content, its Loops and Operations screens and 86 saved records.

## Shape

Six places, one top navigation:

- **Today** (v4, 26 December 2026; Figma page 13, frame 119): what waits on a founder, one to-do list per founder side by side, Recent decisions, Since you were last here ([hq-today.md](hq-today.md)). The number of things that wait on a founder is shown beside Today on every page and in the tab title.
- **Map**: five parts, shown as tabs. Every item has one home. Other parts link to it.
  - **App**: what a shop can do. Purchase, Production, Sales, More.
  - **Intelligence**: what the business data and outside evidence can explain.
  - **Agents**: what proposes or acts for a staff member.
  - **Technologies**: what Threadflo built and runs underneath.
  - **Integrations**: someone else's system that can break without a Threadflo change.
  - **An item's page** (v2, 25 December 2026; Figma page 13, frame 111): clicking an item opens it as a full page. On top, its approved design as a prototype to click through, beside its readme (the manifesto). Then the rating as five levels with what each means, then notes. Work, pull requests and connections are folded underneath. The prototype is Figma's own embed of the Threadflo design file, started at the item's frame (`prototypeEmbed` in `lib/living-map/journey-links.ts`): it shows only to someone signed in to Figma in that browser who can open the file, so "See it as a picture" keeps the saved picture one click away. An approved level is filled; a suggested one is outlined. **Following the prototype:** with `NEXT_PUBLIC_THREADFLO_HQ_FIGMA_CLIENT_ID` set (the client id of an app a founder makes at figma.com/developers/apps, with `https://hq.threadflo.in` added under Embed API; not a secret), Figma tells the page which screen is showing. A screen that belongs to another item gets one line under the prototype, "You’re on Purchase Returns · Open its page"; the page never changes by itself. `lib/living-map/design-screens.ts` finds the item: the one that names the screen as its frame, else the most specific one that lists it, else the module whose approved section holds it (`design-screens.json`, read from the design file on 25 December 2026). The button beside the title brings the map back beside a narrow pane.
  - **Problems** (2 January 2027; Figma page 13, frames 131 to 133): a tab, and not a part. What shop owners want solved, broken down from the problem statement to the smallest problem, each with how we know it is real. The founders change it on the page, and the tree itself is never in the code ([hq-problems.md](hq-problems.md)). Built, and not switched on.
- **Sales** (25 December 2026; Figma page 13, frames 116 to 118 and 120): what the founders send, the sheet of who they have reached out to, and each person's WhatsApp chat and emails with a reply to draft ([hq-sales.md](hq-sales.md)). The WhatsApp chats that wait for a reply are here too, counted beside Sales.
- **Work** (v2, 25 December 2026; Figma page 13, frame 112): the active work and one button, **New work**. Plans that wait on a founder come first, then one list of what runs and what is ready to review. Jobs that stopped in the last three days are one line that opens. Every job, the plans built part by part, read-only checks, sessions, reviews, Macs and usage are under one fold, "Everything else". The form shows the words, the item and one button; where it runs, a loop and what the planner is told are under "More options". One object for prompt, plan, approval, run and report.
  - **HQ improves itself** (26 December 2026; Figma page 13, frames 121 and 122): what HQ may do by itself, its last look, its suggestions, what it changed and what it learnt. Off until a founder switches it on ([hq-improve.md](hq-improve.md)).
  - **New work** is the form a job draft is queued with, with nothing filled in: what the job should do, the map item, a Mac or the cloud. It queues an ordinary job about that item (`queueNewJob`); no draft is saved. It is planned first, and nothing is built before a founder approves the plan.
  - **A stopped job** has **Start again** (only a job that began as a founder's words about an item) and **Dismiss**, on Work and on its own page. Start again queues the same words, item, loop and place as a new job against the code as it is now, and puts the stopped one away (`retryJob`). Dismiss moves a failed job to cancelled and keeps why it stopped (`founderControl`, `dismiss`). A press sent twice does it once.
- **Logistics** (21 December 2026): accounts and who can sign in, money and renewals, the names of HQ's settings, Macs, contacts, documents and house rules. HQ never stores a secret and works out every status itself ([hq-logistics.md](hq-logistics.md)). Since 25 December 2026 HQ also stores files, sorted into categories, in a private bucket ([hq-files.md](hq-files.md)).
- **Research** (23 December 2026): what the founders' Claude and ChatGPT chats settled, by topic. See [hq-research.md](hq-research.md).

Vocabulary shown to founders: goal, note, work, decision.

Rules:

1. A rating is labelled Suggested until a founder approves it. Never convert a suggestion into an approval.
2. An integration shows connection status before its rating.
3. `componentId` is the permanent identity for notes, ratings, decisions and sessions. Navigation ids may change.
4. Nothing runs without a founder's approval, except a small improvement HQ starts itself while a founder allows that ([hq-improve.md](hq-improve.md)). Importing saved records never replays them.

## Manifestos and agent verdicts

Founders' decision, 20 December 2026. Ratings come from a manifesto.

- `docs/manifesto/README.md` is the Threadflo manifesto. Every map item has its own at `docs/manifesto/<kind>/<name>.md` (`module:purchase` → `docs/manifesto/module/purchase.md`), in one fixed shape: Purpose, Who it serves, Done means (`1. D1: …`), How to check, Out of scope, Evidence so far.
- The first drafts were generated from the map by `npm run manifesto` and are marked Draft. Founders edit a manifesto by pull request and approve it by merging one that sets `status: approved`. There is no other way to approve one.
- HQ reads the files through `lib/living-map/manifesto-bundle.json`, written by the same command. `npm run manifesto:check`, and `scripts/manifesto-tests.ts` in `test:atlas`, fail when a file or the bundle is missing or out of date.
- A founder asks two agents to judge an item against its manifesto. That is a read-only job on the Mac queue with both approvals ([hq-shared-worker.md](hq-shared-worker.md), "Judging an item against its manifesto").
- The result is an agent verdict: Achieved or Not yet. It is shown beside the rating and never as the rating. Rule 1 holds: only a founder's approval publishes a rating.
- A verdict belongs to one manifesto revision (the SHA-256 of the file's body) and one commit. Editing the body makes it stale.
- A founder asks for one of four read-only checks from Work: releases, pull request stacks, findings and evaluations. Each is a job on the Mac queue with both approvals and no agent ([hq-shared-worker.md](hq-shared-worker.md), "Steward jobs"). A report is a suggestion and changes nothing.

## Design tokens

CSS custom properties, matching the Figma variables in `HQ / Colours`:

| Token | Value | Use |
| --- | --- | --- |
| `--hq-paper` | `#ffffff` | Surfaces |
| `--hq-canvas` | `#f7f7fa` | Map background |
| `--hq-ink` | `#1b1f35` | Text |
| `--hq-muted` | `#646779` | Secondary text and icons |
| `--hq-rule` | `#e3e5ec` | Borders and dividers |
| `--hq-accent` | `#405f9e` | Selection, links, primary buttons |
| `--hq-soft` | `#ecf1fc` | Selected navigation, on-path node |
| `--hq-hover` | `#f4f6fb` | Cards, hover, neutral tags |
| `--hq-wire` | `#c2c9d8` | Inactive map lines (1.25px) |
| `--hq-line` | `#6a85bf` | Active map lines (1.75px) |
| `--hq-ok` / `--hq-ok-bg` | `#237556` / `#e7f4ee` | Verified, connected |
| `--hq-warn` / `--hq-warn-bg` | `#8a5a14` / `#fdf3e3` | Needs a founder, not connected |
| `--hq-merged` | `#7e52af` | Merged pull request |

Type is Manrope. Wordmark 21/26 800. Title 26/32 700. Panel title 23/30 800. Heading 15/22 700. Body 14/21 500 (strong 600). Node 13/18 700 with −0.2px tracking. Small 12/18 500 (strong 600). Icons are Lucide at 16px.

Layout: header 72px with a bottom rule. Parts bar 52px. Inspector `clamp(353px, 40%, 428px)`. Map nodes are at least 56px tall, 12px radius, 1px rule border. The selected node fills with accent. The on-path node uses soft. An unfinished item has a dashed border. Reading view centres details at up to 685px. Content pages centre a 760px column beside a 300px rail.

## Phases

1. **Shell and parts.** Top navigation, five part tabs, tokens. Today and Work assembled from data the ledger already has. Tree limited to components registered in `lib/living-map/graph.ts`.
2. **Full tree.** Register the Site's twelve additions and the new integrations (Tally, Shopify, Razorpay, WhatsApp) so they can hold notes and ratings. The Site's ids use `technology:` and `intelligence:` prefixes. The graph now has those two node kinds (graph version 5), and the twelve ids are kept exactly.
   - A draft pull request is not code. Competitors, Decision intelligence, Reordering and Assortment & pricing are `proposed` until their drafts land, so they cannot be rated yet. The other eight are `partial`, each with paths on this branch.
   - The four new integrations have no goal. The map shows "Goal needed". Only a founder writes one.
   - An integration's status card shows recorded observations only (`connection` in the atlas). Without one it reads "Connection: Not checked".
   - "Depends on" and "Used by" come from the graph's `depends_on` and `reads_from` edges, then from a shortcut to an item in another branch: a technology or integration is used by what it points at, and anything else depends on what it points at.
   - Accounting sync now lives under App, More, Connections. Integrations holds only outside systems and the shop's own machines.
3. **Today feed.** "Since you were last here" per founder, from GitHub, the ledger and co-founder activity.
   - The ledger table `founder_visits` holds, per verified founder id, when they last opened Today, the visit before it and a display name (their name, or the part of their email before the @).
   - Opening Today posts once to the workspace route, which records the visit after reading. Opening it again within 30 minutes continues the same visit and writes nothing. Polling only reads.
   - The list merges other people's session events and notes with pull requests GitHub reports as updated since the previous visit. A founder's own actions are left out. Session events follow session membership. A first visit shows the latest ten.
   - Next up lists items either founder touched most recently, then the App modules, four at most. The check is the approved rating's milestone, or the atlas `next` text.
   - Search HQ reads only what the page has already loaded.
4. **Work.** Port the Site's Loops and Operations onto the shared worker ([hq-shared-worker.md](hq-shared-worker.md)).
5. **Import.** Map the Site's owner to a verified founder identity, then import the 86 records as history. Retire the Site only after counts reconcile. One scan cache was truncated in the export and nine assignment contexts were reconstructed.

The Site's source and private export are held outside this repository. Never commit the private export.

## Deploying HQ

HQ deploys itself (set up 22 Dec 2026). The `threadflo-hq` Vercel project builds every push to `main` as a **Preview** deployment, and `hq.threadflo.in` is attached to that branch. Until the domain is switched it follows `claude/hq-worker-queue`, which also builds. `scripts/vercel-ignore-build.mjs` (vercel.json `ignoreCommand`) decides: threadflo-hq builds only those branches, and the merchant app skips them.

HQ builds on a machine with 8 GB of memory, the merchant app on one with 16 GB. Three things keep HQ's build inside 8 GB:

- `next.config.mjs` does not use webpack's saved cache on a machine under 12 GB. That cache holds earlier builds too and is loaded whole. By 26 December 2026 it no longer fitted: every build from 02:44 UTC that day ended in "Out of Memory", and `hq.threadflo.in` kept showing the last good one. Without it, compiling needs 2.9 GB instead of 5.4 GB and is no slower.
- `npm run build` gives the build half of the machine's memory and prints the amount in the log.
- The biggest single need is then the type check, 3.3 GB on 26 December 2026 of the 4 GB allowed. If HQ's log ever says "JavaScript heap out of memory", that has outgrown it: leave the type check to the pull requests, or give HQ a larger machine.

Both projects share vercel.json, so two things keep a merge to `main` from putting the merchant app live. Keep both:

1. The script skips `main` for every project except threadflo-hq.
2. In Vercel, the production branch of **both** projects is `hq-production` (Settings → Environments → Production → Branch Tracking), a placeholder nobody pushes to and vercel.json never builds. Do not set it back to `main`. Merchant releases stay manual.
