# Problems in HQ

One page in HQ shows what shop owners want solved, broken down in order: the problem statement at the top, the big problems under it, and smaller problems under those, as deep as the founders take it. It is at `/internal/control-room/map?area=problems` (Map → Problems). Founders only. Asked for by Maadhavan on 2 January 2027, so that what Threadflo builds can start from a problem. Design: Figma file `ma4D4N0ZqiLaChtxI3g50W`, page 13, frames 131 to 133.

Status: **built, and not switched on.** It has been tested with an invented example on a throwaway database. See "Switching it on".

## The tree is not in the code

This repository is public, and the tree holds what shops said. So the tree lives only in HQ's database, and nothing from it belongs in the code, in a commit or in a pull request. What the code holds (`lib/hq-problems/sample.ts`) is an invented bakery, for the tests and for the design preview on a developer's computer. Hosted HQ never shows it.

Two things follow:

- Both founders change the tree on the page. No release is needed for that.
- The page that holds the words is open to founders only, like the rest of the founder API.

## What a problem holds

| | |
| --- | --- |
| The problem | A short title, up to 120 letters. The statement may take 300 |
| What happens | The exact problem: who has it, when, what goes wrong and what it costs them. It is on the page itself, under the title, at every level |
| How we know | Each quote or source: who said it, in their words, a link, and whether **a shop told us**, it is **from our notes on a shop**, or **we read it** |
| What it costs a shop | A figure, with where it comes from |
| How to measure it | A number that gets better when the problem is solved |
| What a shop pays for today | A person it hires, or a product it can buy, with the price |
| Why it happens | One reason on each line |
| What Threadflo has for it | Items of the Map, with how far each is today |
| Notes | Anything else |
| Words Claude proposes | Other words for a problem a founder has already agreed to |

Only the title is required.

## What the page shows

- **The tree.** The statement runs across the top. Under it there is one column for each level, and the page reads 1, 1.1, 1.1.1, then down. The order is the founders': most important first.
- **How each smallest problem is known.** One sign on each: the best proof it has. With no proof it has a dashed edge and counts as **our own guess**. The bar at the foot says how many there are of each. Only the smallest problems are counted, because a problem with others under it is carried by those.
- **Suggested or agreed.** A problem written by Claude is a suggestion until a founder presses **Agree** or changes its words. An agreed one has its number filled in. A founder can agree to one problem, or to one and everything under it. Adding what a shop said is proof, and does not count as agreeing.
- **Words Claude proposes.** Claude never writes over words a founder agreed to. Its own stand beside them, on the page for the statement and in the side pane for any problem, until a founder presses **Use these words** or **Keep ours**.
- **One problem, opened.** Everything it holds, and buttons to change it, to add a problem under it, to move one up or down, and to add what a shop said.
- **On a phone** the tree is a list. Each level steps in.

## How it works

```
problems.tsx ─► /api/internal/hq-worker/problems ─► lib/hq-problems/store.ts ─► threadflo_hq.problems
```

- A row knows the problem it sits under and its place there. The numbers are worked out each time (`grow` in `lib/hq-problems/view.ts`), so moving a problem renumbers the rest by itself.
- Every save carries the version the founder was looking at. If the other founder changed the problem meanwhile, HQ refuses the save and says so. It never writes over their change. Agreeing works the same way, so nobody agrees to words they did not see.
- One change runs at a time, so two founders moving and removing at once cannot leave a problem under one that is gone.
- Everything typed goes through HQ's screen for passwords and keys. Links must start with `https://`. The log gets an error's kind and never a word of the text.

## What HQ keeps

`threadflo_hq.problems` (`supabase/hq/026_problems.sql`): one row for each problem. What a problem holds is one `detail` value that the app checks, so a new kind of detail needs no new SQL file. There is one problem statement at a time.

Taking a problem off the page hides it and everything under it, with who did it and when. It can be put back straight after. HQ's own login cannot delete a row.

## Switching it on

Each step is a founder's. None has been done.

1. Run `supabase/hq/026_problems.sql` once in the `threadflo-hq` database. Until then the page says "Not set up yet". It does not need `025_pilots.sql`, and the two can go in either order.
2. Put the first tree in. Claude's draft is one private SQL file outside this repository, which also does step 1. It fills an empty table and does nothing to one that has a problem in it. Or start from an empty page and type the statement.
3. Merge. That rebuilds HQ, and the Problems tab appears.

It costs nothing to run: no timer, no model call and no outside service.

## Limits

- Up to 300 problems and eight levels. The page is easy to read up to about four levels and fifty problems.
- No history of older wordings. HQ keeps who changed a problem last, and when.
- It does not say yet which AI employee takes on which problem. That waits for the founders' line-up.
- What a shop said is typed in by a founder. Nothing is read from WhatsApp, Sales or the app.

## Tests

- `scripts/hq-problems-tests.ts` (in `test:atlas`): the order and the numbers, how a problem is known, and what the page refuses, on invented problems.
- `scripts/hq-problems-db-tests.ts` (in `test:hq-worker`): storage on real Postgres, as HQ's own login.
