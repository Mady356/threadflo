# Sold out pieces: how it works

Status: **built for review, off for everyone.** Maadhavan agreed the idea and the drawing on 26 December 2026 ([Figma, W1 and W2](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=3218-4675)).

A shopper picks a size that is sold out. A small box under the shop's own button lets her ask for it. The owner sees what was asked for, next to what Threadflo already knows, and decides.

```
shop's Shopify page ── sold-out.js ──► POST /api/shop-ask ──► database: store, switch, limits (one step)
  (same theme block        box under the button        a count, or a number she typed
   as the chat)
owner ── the item, "Asked for online" ──┐
owner ── Online agent → Sold out pieces ┴► /api/online-agent/sold-out ──► the list, names from Shopify, stock and jobs from Threadflo
```

**It never** follows a shopper, messages anyone, promises a piece, changes the store or starts work. It uses no AI.

## What the owner sees

- **One line on the item:** "4 waiting for XL · tapped 23 times this week". It shows when somebody is waiting or at least 3 wanted it. Otherwise nothing shows.
- **Tapped is not the same as opened.** A shopper who picks XL wanted XL. When every size is sold out the page opens on the first one, which nobody chose, so that counts as "opened" and no size is named.
- **What Threadflo knows,** once the owner has matched that Shopify size to an item: pieces free in the shop, pieces with a karigar, pieces planned, and how the last batch came in. For an item that is only ever bought it shows the last purchase and does not offer to make more.
- **Make more** opens a production order with the piece, the size and the number waiting filled in. It is not saved. A plan already open on that phone is never replaced.
- **Not making it again,** for one size or the whole piece. The numbers left for it are deleted at once and the box goes from the store within a minute or two. It can be undone.
- **When it is back on the store** the owner messages people one at a time, oldest first, from their own WhatsApp. Threadflo opens WhatsApp with the words filled in. It cannot know whether send was pressed.

Names and stock on these screens come from the shop's own Shopify connection. Nothing a browser sends is shown as a name, so made-up numbers never reach the list.

## What is kept

- **Counts:** for each size and day, how often it was picked and how often the page opened on it. Nothing about who. They go after 60 days.
- **A WhatsApp number,** only when she types it and presses the button, for one size of one piece. It is deleted after 60 days, at once when the owner stops making the piece or disconnects Shopify, and when she presses "Take my number back". That button works even after the shop turns this off. The key for it is kept in her own browser, so it does not work from another phone.
- Her internet address is turned into a code for the day's limits. The salt it was made with is deleted when the day is over.
- The page sets no cookie. It counts nothing for a shopper who has refused analytics in Shopify's own consent banner, in the theme editor, or on a page the browser prepared and nobody looked at.
- Owners and admins see the last four digits. The full number is in the WhatsApp link.

| Limit (`ASK` in `lib/online-agent/asks.ts`) | |
| --- | --- |
| Numbers left at one shop in a day | 300 |
| Taps and opens counted at one shop in a day | 20,000 |
| Numbers, and taps or opens, from one visitor in a day | 10 and 200 |
| Pieces one phone number can wait for at one shop | 10 |

A program can fake the address it comes from, so the limits matter more than the address.

## Before a real shop uses it

1. **Advik agrees too.** INT-RESEARCH-05 and INT-EXP-003 ruled out new tracking on shops' pages. This counts taps, without a person.
2. **A lawyer reads the words in the box.** From 13 May 2027 India bans tracking anyone under 18, and a child's phone number needs a parent's consent. The box does not ask her age. It also says "Only the shop sees it", while Threadflo's server keeps it for the shop.
3. **Somebody who speaks Hindi well reads the Hindi.**

## Turning it on for one shop

1. Apply `supabase/migrations/20261226210000_sold_out_pieces.sql`.
2. Name the business in `THREADFLO_ONLINE_AGENT`, the same list as the chat. The daily clean-up needs `CRON_SECRET`. No AI key is needed.
3. Publish the theme block: [shopify/README.md](../../shopify/README.md).
4. The owner turns it on under Shopify → Online agent → Sold out pieces, and switches the block on in the theme editor. The chat and this have separate switches, so either can be on alone.

For stock, jobs and the line on the item, that shop's Shopify sizes must also be matched to Threadflo items: [what the chat needs](online-agent.md#what-in-the-shop-now-needs). Without that the list, the numbers and the messages still work.

If a theme puts the box in an odd place, add `<div data-threadflo-sold-out></div>` where it should go.

To stop it: the owner's switch, the theme editor, disconnecting Shopify, or clearing the setting.

## Tests

`npm run test:online-agent` (the words, the limits, the real migration in an in-process Postgres, and the public address end to end). `npm run test:online-agent:browser` (the box in a real browser, on pages that copy two kinds of theme).

All 247 migrations were also applied in order to a real Postgres 16. There the stock, jobs, orders and purchases came from the app's own tables, and 24 shoppers asked at once: every tap and number was counted once, and the day's limit held exactly.

Not tested: a real store or theme, a real phone, the theme block inside Shopify, the daily timer on Vercel.

## Known gaps

- **It does not know who bought after a message,** so no fee can be worked out from it.
- **The owner is not told when a size is back,** except on the item and in the list. Nothing is pushed to a phone.
- Anybody can type somebody else's number. The shop then sends that person one message.
- Shopify is read when the owner opens the item or the list. A size that comes back and sells out again between two looks is not noticed.
- "Planned" and "with a karigar" read the 26 newest open production orders for that item.
- A size that is not for sale in the shopper's country looks sold out to her, and is on sale for the owner.
