# Sold out pieces: how it works

Status: **built for review, off for everyone.** Maadhavan agreed the idea and the drawing on 26 December 2026 ([Figma, W1 and W2](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=3218-4675)). What the build added is drawn beside them, in [W3](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=3237-5383).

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
- **"Not known" instead of 0.** An order typed by hand names no item, and the app's own form for stock has nothing to pick one with. While such an order is open the page says "Not known" or "At least 10 pcs". Orders started with Make more do name the item.
- **Make more** opens a production order with the piece, the size and the number waiting filled in. It is not saved, and only looking leaves nothing behind. If another order was begun on that phone, that one shows first, with a button to clear it.
- **Not making it again,** for one size or the whole piece. The numbers left for it are deleted at once and the box goes from the store within a minute or two. A shopper who had asked is told so on that page. It can be undone, and then she has to ask again.
- **When it is back on the store** the owner messages people one at a time, oldest first, from their own WhatsApp. Threadflo opens WhatsApp with the words filled in. It cannot know whether send was pressed. Writing to somebody before it is back keeps their place, so they are still told.

Names and stock on these screens come from the shop's own Shopify connection. A size is written down only once Shopify says the store has it, so an invented one leaves nothing behind.

## What is kept

- **Counts:** for each size and day, how often it was picked and how often the page opened on it. Nothing about who. They go after 60 days.
- **A WhatsApp number,** only when she types it and presses the button, for one size of one piece. It is deleted after 60 days, and at once when the owner stops making the piece or disconnects Shopify. Old ones go once a day (`/api/online-agent/daily`) and each time the owner opens the list.
- **"Take my number back"** deletes it from any browser she asked in. She sees it on that size's page for as long as the number is kept, also when the shop has turned this off or the size is on sale again. Her page asks whether the number is still there, so once it is gone the page stops saying the shop has it. Another phone does not have the key.
- **The country code** stands in the box from the start (+91, or + for a shopper abroad). Without a code only an Indian mobile is taken, because a guess would write to a stranger.
- Her internet address is turned into a code for the day's limits. The salt it was made with is deleted when the day is over.
- The page sets no cookie. It counts nothing for a shopper who has refused analytics in Shopify's own consent banner, in the theme editor, or on a page the browser prepared and nobody looked at.
- Owners and admins see the last four digits. The full number is in the WhatsApp link.

| Limit (`ASK` in `lib/online-agent/asks.ts`) | |
| --- | --- |
| Numbers left at one shop in a day | 300, and the owner is told when it is full |
| Taps and opens counted at one shop in a day | 20,000 |
| Sizes met for the first time that Shopify is asked about in a day | 5,000 |
| From one visitor in a day: numbers, taps or opens, new sizes | 20, 200 and 200 |
| Pieces one phone number can wait for at one shop | 10 |

A program can fake the address it comes from, so the limits matter more than the address. Many phones in India share one address, so a visitor may do a lot.

## Before a real shop uses it

1. **Advik agrees too.** On 27 November 2026 the Shopify research was approved with "no new storefront tracking" (INT-RESEARCH-05), and on 4 December no tracking change was approved (INT-EXP-003). That was about the research, not a ban for good. This counts taps, without a person.
2. **A lawyer reads the words in the box.** From 13 May 2027 India bans tracking anyone under 18, and a child's phone number needs a parent's consent. The box does not ask her age. It also says "Only the shop sees it", while Threadflo's server keeps it for the shop.
3. **Somebody who speaks Hindi well reads the Hindi.**
4. **The lawyer also reads the part for shoppers on our privacy page** (`app/legal/privacy`), written on 26 December 2026. It is public only once the merchant app is released.

## Turning it on for one shop

1. Apply `supabase/migrations/20261226210000_sold_out_pieces.sql`.
2. Name the business in `THREADFLO_ONLINE_AGENT`, the same list as the chat. The daily clean-up needs `CRON_SECRET`. No AI key is needed.
3. Publish the theme block: [shopify/README.md](../../shopify/README.md).
4. The owner turns it on under Shopify → Online agent → Sold out pieces, and switches the block on in the theme editor. The chat and this have separate switches, so either can be on alone.

For stock, jobs and the line on the item, that shop's Shopify sizes must also be matched to Threadflo items: [what the chat needs](online-agent.md#what-in-the-shop-now-needs). Without that the list, the numbers and the messages still work.

The box stands under the shop's own button and takes the size from the shop's own form. Where a theme shows no form or no sizes, it stands under the price and she picks the size in the sheet. If a theme still puts it in an odd place, add `<div data-threadflo-sold-out></div>` where it should go.

To stop it: the owner's switch, the theme editor, disconnecting Shopify, or clearing the setting.

## Tests

`npm run test:online-agent` (the words, the limits, the real migration in an in-process Postgres, the sign-in gate, and the public address end to end). `npm run test:online-agent:browser` (the box in a real browser, on pages that copy many kinds of theme).

Tried by hand on 26 December 2026:

- All 250 migrations in order on a real Postgres 16, with stock, jobs, orders and purchases in the app's own tables and jobs made by the app's own code.
- Up to 24 shoppers at once, also while the owner gives a piece up, while Shopify is disconnected and while the daily clean-up runs: every step counted once, no number left behind, the day's limit held exactly. Two screens reading the list while a piece is given up do not get in each other's way.
- The app itself running on one machine with a stand-in database: a made-up shop page asked and took the number back through the real sign-in gate.

Two reviewers who had not seen it being written found 29 faults. The worst were that the sign-in gate kept every shopper out, and that "Message the next one" opened the wrong person's chat. All 29 are fixed and tried again. Reading the finished code once more from the start then found seven smaller ones, also fixed. The worst: after the shop had deleted a number, that shopper's page went on saying the shop had it. Nobody but the one who wrote them has read these fixes yet.

Not tested: a real store or theme, a real phone, the theme block inside Shopify, a real Shopify answer, the daily timer on Vercel.

## Known gaps

- **It does not know who bought after a message,** so no fee can be worked out from it.
- **The owner is not told when a size is back,** except on the item and in the list. Nothing is pushed to a phone. Shopify is read when the owner opens either, so a size that comes back and sells out again between two looks is not noticed.
- Anybody can type somebody else's number. The shop then sends that person one message.
- When a piece has colours and sizes, pressing only a colour counts as the size that came with it.
- An order line counts as with a karigar as soon as any material for it is out, even if that is enough for only some of the pieces.
- A size that is not for sale in the shopper's country looks sold out to her, and is on sale for the owner.
- One person with many addresses can use up a shop's 300 numbers for a day.
- The owner's list holds 200 sizes. The ones still wanted come first and the ones given up last, so a shop that gives up hundreds sees only some of those. Shoppers are still asked about none of them.
