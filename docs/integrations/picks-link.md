# Picks: a page of what she liked, sent on WhatsApp

**Sales → Sell → tap the hearts → Send picks.** Off until `THREADFLO_PICKS` names the business. Needs one database change: `20261226120000_picks_links.sql` (three new tables and one function, nothing existing is touched).

A customer likes four pieces and leaves to ask her mother. The shop sends her one private link. Her family opens it, taps hearts and picks a day to come. The shop sees which pieces were liked and starts her sale from there.

## What the shop does

1. **Taps the heart** on the pieces she likes in Sell. With nothing in the sale, the foot of the screen says "4 liked · Send picks".
2. **Chooses the customer** if none is chosen, checks the pieces, and decides whether to show prices and a video call. A piece with no photo is left out and says so. A page holds 12.
3. **Presses Open WhatsApp.** WhatsApp opens on the shop's own phone with the message written. A person presses send. Threadflo sends nothing by itself.
4. **Reads the answers** in Draft Sales under Picks sent: hearts on each piece, the day she chose, how many times the page was opened and the day it was last opened. **Start her sale** opens Sell with her name on it. The pieces are not added by themselves.

The first time, an owner or admin fills in the shop's name, its WhatsApp number and its address. A salesperson sees the picks they sent. A manager, admin or owner sees the whole branch's.

## What the page shows, and never shows

| The page shows | The page never shows |
| --- | --- |
| Photo, a name a buyer can read, price with GST if the shop chose it | Her name or number |
| Here today, ask before you come, or gone | How many pieces there are |
| Hearts so far, as a total | Who tapped, or who opened it |
| The shop's name, address and WhatsApp | Costs, suppliers, item codes, or any other piece |

Photos are turned upright and made smaller, and the place and time a phone writes inside a photo are removed.

## Rules that are easy to break

- **Whoever has the link can open the page.** The code is 12 letters and numbers nobody can guess, search engines are told to keep away, and the page closes after 30 days or when someone presses Stop it now. Photos can stay in a cache for up to an hour after that.
- **Only totals are kept, and when the page was last opened.** No visitor id, no address of the phone, no cookie. The privacy page lists everything kept, and a test fails if the tables start keeping more. A phone remembers its own hearts by itself. So one person with two phones is two hearts, and the numbers are a hint, not a count of people.
- **Opens are counted by the page, not by the request.** WhatsApp fetches the link to draw its preview, and that is not a visit.
- **Nothing is kept aside.** The page says so. Stock and prices are read each time it opens, so a piece that sells says Gone.
- **With no business named, the public address never asks the database.** The code can go live before its tables do.
- **Old pages are deleted** when the shop next sends picks, 60 days after they closed.

## Files

| File | Job |
| --- | --- |
| `lib/picks/model.ts` | Codes, Indian days, and every message |
| `lib/server/picks.ts` | The shop's side, then the public side |
| `app/p`, `app/api/picks` | The only addresses that open without signing in (`middleware.ts`) |
| `components/picks` | Her page |
| `components/threadflo/sales/Picks.tsx` | Send picks, Picks sent, her answers |
| `scripts/picks` | A made-up shop on an in-process Postgres |

`npm run test:picks` runs the tests. Prices, stock, names and photos come from the same code as [the shop on Google](google-shop.md).

## Turning it on for one shop

1. Both founders agree to counting opens and hearts, and have read what the privacy page will say. That part shows by itself once a business is named.
2. Apply the database change.
3. Put the business id in `THREADFLO_PICKS`, set `effectiveDate` in `app/legal/legal.tsx` to the day of the release, and release.
4. The owner opens Send picks once and fills in the shop's details.

To turn it off, take the business out of `THREADFLO_PICKS` and release. Its open pages then say they have closed.

## Not proven yet

- No real shop has used it, and the database change has not been applied anywhere.
- The link's preview has not been seen inside a real WhatsApp chat, on Android or iPhone.
- It has not been opened on a real phone on a shop's own internet.
- Nobody outside the team has read the page's words.
