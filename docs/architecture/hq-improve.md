# HQ improves itself

Decided by Maadhavan, 26 December 2026. HQ learns from its own jobs, suggests improvements, builds small ones without a founder's press, and merges those that change only screens on a short list. Until then nothing in HQ was approved or merged without one; for everything a founder asks for, that still holds.

It is **off** until a founder switches it on, on Work → "HQ improves itself" (Figma page 13, frames 121 and 122).

## The three settings

| Setting | What happens without a founder |
| --- | --- |
| **Off** | Nothing. |
| **Suggest** | Once a day HQ judges one part of the app on the founder's Mac, reading only, and writes suggestions and lessons. |
| **Suggest and run small ones** | The same, and HQ builds small ones, at most 2 a day. It merges those on its list; the rest waits for a founder's Merge. |

The founder who switches it on gives the permission, for a Mac enrolled with their own account. It covers that Mac only. The other founder can switch it off, or take it over with their own Mac. Either ends what HQ had begun under the first permission. `improve_settings` has one row: the mode, who set it, which Mac, and why HQ stopped by itself.

## A day

There is no timer: Vercel runs none for HQ. A Mac asks HQ for work anyway, and that request looks at most once a minute whether something is due (`improveSoon`). A founder opening Work does the same.

1. **Look.** From 01:00 in India, the first time the chosen Mac asks for work that day, HQ queues one judge job ([hq-shared-worker.md](hq-shared-worker.md), "Judging an item against its manifesto") for the part that was judged longest ago or never: the big parts first, then HQ itself, then each workflow. "Look now" does it at once. A founder's own jobs always go first.
2. **Read.** When the look ends, or after 3 hours without an end, one model call reads the verdict, the jobs that ended in the last day and a half and why they stopped, what was suggested before and what became of it, the founders' reasons, the lessons so far and the part's decisions. It answers with a summary, lessons and suggestions. An answer HQ cannot use is asked for three times, and then the day is closed without it.
3. **Build**, only in the third setting and only after a look that went through. HQ takes the newest small suggestion for a part with screens it may change (`ownPlaces`). When there is none, an agent looks for one small thing itself on the screens of one part (`searchParts`), one part after the other and each at most once in 14 days. One change at a time: the next begins only when HQ is live with the one before. While 3 of its own wait for a founder it starts no new one, and Work says so. Switching it off and on again gives no new day.

## What HQ may approve and merge itself

Two places decide this, inside the queue's own transaction and at that moment (`hq-improve-gate.ts`). The rules are pure functions in `hq-improve-view.ts`, and no answer of a model can widen them.

**A plan** is approved by HQ only when all of this holds. Otherwise it waits on Work like any plan.

- HQ started the job itself (`packet.improve`), the setting still allows it, and the Mac is the one the founder chose.
- It is small by HQ's existing rule: at most 2 tasks and 12 agent starts, and no file about money, stock, sign-in, access, the database, server code, settings or scripts (`hq-job-size.ts`). The Mac judges the plan it derived itself by the same rule, and starts it without a click only where a person there switched on "Run small jobs without asking".
- It ends in a pull request and runs once.
- It changes at most 3 files, all of them `.tsx` or `.css` under `components/threadflo`, `components/passport` or `components/vision`, or one of HQ's own pages that only show something. Never a page or layout under `app/`, a shared style or menu, tests, or a screen whose name says selling, stock, labels, scanning, messages, connections, settings or people. HQ's rules, its Work page and its job page are not among them, so HQ cannot change what it may do.

Building merges nothing. What HQ builds is a draft pull request; when it is not on the list below, it waits for a founder's Merge.

**A pull request** is merged by HQ only when HQ approved its plan, and:

- every file is on the list in `ownScreens`: the past production records, the styles of Production home and Intelligence, and HQ's own map. Each was read before it went on the list: people reach it; it saves and sends nothing; it decides nothing about who sees what, and works out no price, tax or stock; and no screen for selling, buying, stock or bills uses it. A harmless name is not enough: Search hides records by role, `ProductionWorkspace.tsx` issues pieces, `Contacts.tsx` keeps GSTINs. A test fails when a listed screen begins to save or to check access; take it off the list then. A founder makes the list longer in a pull request;
- the Mac checked it on top of `main`: types, ESLint, and the repository tests that use its files;
- the reviewer, always another agent than the builder, passed all of it;
- it is at most 3 files and 120 changed lines;
- none of GitHub's own checks failed, none is running and at least one passed. While they run HQ looks again every 10 minutes, four times. Then a founder decides;
- no founder took it over, by approving its plan or asking for a check.

The Mac then does exactly what it does after a founder's press: it verifies everything once more and merges that commit.

**A merge rebuilds HQ and never releases the merchant app.** A release stays a founder's own step. Before one, read "Changed by HQ itself" on Work: shops get those changes with it.

## Said honestly

A plan HQ approved has HQ's own id as its approver (`hqItself`, no account), never the founder's. The job's page says "HQ started this job by itself", who allowed it, and that HQ approved the plan and merged it. Work says "Started by HQ itself". These jobs have no Slack thread: the channel gets only the notices below.

## When HQ stops by itself

HQ ends its own open jobs, tells the founders once, and waits for "Start again":

- `deployment_failed`: HQ did not come up after a change it merged. Undo that pull request on GitHub first.
- `two_stopped`: two of its own changes in a row stopped before they were done. Running out of tokens, and an agent that found nothing to plan, do not count.
- `mac_declined`: its job was not confirmed on the Mac, usually because "Run small jobs without asking" is off there.

## Lessons

A lesson is one sentence for later jobs, with what showed it. Every lesson has to name a job or the verdict it comes from, or it is dropped. The ones about a job's part, and the ones that hold everywhere, travel in the job's context as "HQ, learnt from earlier jobs (an AI wrote it)", at most three a job ([hq-shared-worker.md](hq-shared-worker.md), "What HQ tells the planner"). They are background: they cannot change what was asked for, nor any rule here.

A lesson that shows again counts up. The model may retire one the day shows to be wrong. A founder's **Forget** retires it for good: HQ does not learn the same again. The 40 that came up most stay.

## What a founder does

- **Build it** queues a suggestion as an ordinary job of theirs: any Mac plans it, and its plan waits for approval.
- **Not this**, with a reason if they like. HQ reads the reason before it suggests again.
- **Undo**: Revert on the pull request's page on GitHub.
- Notices: when HQ merged something, when something of its own needs a founder after all, and when it stopped. Everything else is on Work only, and its jobs make no to-dos.

## What the model sees

The same model as Research and Slack notes, through Vercel AI Gateway (`gatewayAsk`). It gets titles, reasons, verdicts, decisions and the founders' reasons, screened for keys, addresses and private paths; never code, plans, customers' details or a pull request. Its answer is cut to size and screened again, and text in it is data.

## Not part of this

- Releases, database changes, and anything about money, stock or sign-in.
- The merchant app's own error records. HQ cannot read them yet: that needs an address in the merchant app and a release.
- Reading a patch: the Mac never sends one. A founder reads it on GitHub.

## Files

| Part | Where |
| --- | --- |
| Tables | `supabase/hq/023_improvements.sql` (run once by a founder; until then Work says "Not set up yet" and nothing else changes) |
| Rules and words | `lib/living-map/hq-improve-view.ts` |
| The two decisions | `lib/living-map/hq-improve-gate.ts`, called by `report` and `recordShip` in `hq-worker.ts` |
| The day, reading, what founders press | `lib/living-map/hq-improve.ts` |
| Start and address | `improveSoon` in `hq-worker-http.ts`; `app/api/internal/hq-worker/improve/route.ts` (founders only) |
| Screen | `app/internal/control-room/map/improve.tsx` |
| Tests | `scripts/hq-improve-tests.ts` (rules, in `test:atlas`), `scripts/hq-improve-db-tests.ts` (the whole day through the real queue and the Mac's own code, in `test:hq-worker`) |

The Mac app needs no update for this. Its next version says the exception in its own menu.
