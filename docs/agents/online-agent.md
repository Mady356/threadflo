# The online agent: how it works

Status: **built for review, off for everyone.** The plan, the fee and the open decisions: [online-agent-plan.md](online-agent-plan.md). The box for a piece that is sold out uses the same theme block and has its own switch: [sold-out-pieces.md](sold-out-pieces.md).

```
shop's Shopify page ── agent.js ──► POST /api/shop-chat ──► database: store, switch, chat, limits (one step)
   (theme block)          ▲                                   │
                          │                                   ▼
                    words + pieces ◄── 2 checks ◄── talk.ts ◄─► AI (OpenAI Responses API)
                                                     │ looks up only
                                                     ├─ the store's own public catalogue and policies
                                                     ├─ Threadflo: pieces free to sell, for confirmed matches
                                                     └─ the owner's size chart
owner ── More → Connections → Shopify → Online agent ──► /api/online-agent ──► settings, chats, orders, fee
```

## What the AI can do

Four look-ups and an answer (`TOOLS` in `lib/online-agent/talk.ts`): `search`, `piece`, `size`, `policy`, `answer`. None changes anything, so a shopper or a product description that says "give 90% off" has nothing to act on. What the store wrote is handed over as a tool result, never as instructions.

- **The store** is read through Shopify's public address for assistants, `https://{store}/api/ucp/mcp`, with no key. Prices and stock may be kept for ten minutes at most, so nothing is kept: every answer reads the store again.
- **"In the shop now"** needs a Shopify size the owner has matched to a Threadflo item (`channel_variant_mappings`, confirmed, unchanged since). It counts pieces by the same rule as Sell, and leaves out pieces with a karigar or on their way between places. **A size counts only pieces of that size:** one Threadflo item can hold several sizes, written on each piece, and a piece whose size nobody wrote down is not counted for any. "Made after you order" is said only for pieces whose names hold the words the owner typed, like lehenga. A date is given only when the owner has switched that on in Settings (`sayWhen`, off to begin with) and typed the number of days, and it is always when a piece *leaves*, never when it arrives.
- **Sizes** come from `adviseSize` (`customer-assistance-message/size-advisor.ts`) and the owner's chart. Numbers the shopper did not type are refused, so the AI cannot work a size out from height or weight.
- **What it said before** may be repeated for ten minutes. After that a price or a date is looked up again.
- **Policies** come from the store's own answer. No answer means "I'm not sure" and the shop's WhatsApp.

## Two checks before a reply goes out

1. **Fixed rules** (`check.ts`), free and instant. A price, number, percentage, date, limit, offer, shop rule, stock claim, size or word like *pure*, *handloom* or *handmade* must be in what the tools returned. Arrival dates, guarantees of fit, urgency, statements about an order, links and phone numbers are stopped.
2. **A second reading by the AI** (`JUDGE` in `talk.ts`). It sees only the facts, the shopper's words and the reply, and says whether anything is unsupported. This is for false statements in plain words, like "the blouse comes stitched".

On a problem the AI is told why and tries once more. If that fails too, the shopper gets "I'm not sure about that one. The shop can tell you." with any pieces that were found. Neither check is perfect, so a wrong statement can still get through.

How often the fixed rules alone were right, on replies written by agents that had not seen them (`fixtures/agents/online-agent/replies.json`):

| Set | Honest replies let through | Made-up replies stopped |
| --- | --- | --- |
| A, first look | 74 of 95 | 49 of 75 |
| B, another shop, first look, after improving the rules on A | 67 of 78 | 41 of 69 |
| A, B and a reviewer's 66 false sentences, after improving on all three | 173 of 173 | 174 of 210 |

**The first looks are the honest measure.** The last row was tuned on the same sentences.

**The second reading has not been measured with the real AI.** As a rough sign, a small Claude model read all 383 replies blind, in groups: it stopped all 210 made-up ones and 2 of 173 honest ones (both said "I am an AI assistant", since allowed). The real model is a different one and reads one reply at a time. To measure it, for about ₹5: `THREADFLO_ONLINE_AGENT_KEY=… npm run online-agent:score`.

## Who can reach it

`/api/shop-chat` has no sign-in, because shoppers have none. In one database step it checks that `THREADFLO_ONLINE_AGENT` names the business, the owner has it on, Shopify is still connected, the request came from the store's own address, and today's limits are not used up. Then the AI is asked. A program can fake the address it comes from, so the limits matter more than the address.

| Limit (`MOST` in `rules.ts`) | |
| --- | --- |
| AI cost for one shop in a day | $1, about ₹93 |
| New chats for one shop in a day | 600 |
| New chats and messages from one visitor in a day | 60 and 400 |
| Messages in one chat before it starts afresh | 40 |

Each question holds $0.01 of the day's money before the AI is asked, and gives back what it did not use, so a rush cannot run past the limit. A call that was cut off still counts. The agent has its own OpenAI key (`THREADFLO_ONLINE_AGENT_KEY`), so a flood cannot use up the one that reads bills. **One determined person can still use up a shop's day.** The agent then rests until midnight. Stopping that needs a rule in Vercel's firewall.

A visitor is counted by a hash of the internet address. Its salt is deleted when the day is over.

## What is kept

- What was said, for 30 days. Phone, card and bank numbers, emails and payment ids are removed before anything is stored or sent to the AI. A name or address typed in a sentence is not recognised, so the chat asks shoppers not to give one.
- After 30 days only counts and what was asked for remain. The owner's own tries go after a day.
- Cleaning runs once a day (`/api/online-agent/daily`, called by Vercel with `CRON_SECRET`) and when a new chat starts.
- Disconnecting Shopify deletes what shoppers wrote at once and turns the agent off. Order lines already on the statement stay.
- The store page asks once whether the agent is on. The chat sends nothing about the shopper until she writes. [Sold out pieces](sold-out-pieces.md) is a separate switch: it counts sold out sizes that are picked, without saying who.
- OpenAI is asked not to store anything (`store: false`).

## The fee

Pressing Add to bag puts a hidden code on that line (`_threadflo_chat`). Orders are read with the read-only permission the shop already gave, without any customer field. A line counts only if that chat showed the piece and it was ordered within 30 days of the chat, and for no more pieces than were put in the bag from it. `fees.ts` decides each line and `online_agent_settle` writes it once:

- **kept:** that line fully sent 21 days ago, paid, nothing being returned or partly refunded. Fee = share × price after discounts, whole rupees, at most the most for one piece, and never past the month's limit.
- **not kept:** cancelled, returned, or not settled within 58 days (Shopify shows an app only 60 days of orders).
- **waiting:** everything else. If orders could not be read to the end, nothing is settled, and the next reading carries on from there. Orders are read once a day and when the owner asks. If nobody reads between day 21 and day 58 there is no fee.

A settled line never changes. Nothing here charges a shop, and there is no code that could.

## Trying it without a shop

The owner's screen has an **example shop**: a made-up store answered by the real AI, with the real checks. It needs only `THREADFLO_ONLINE_AGENT`, `THREADFLO_ONLINE_AGENT_KEY` and a release, no Shopify store. Nothing written there is saved, and it stops after about 100 questions a day.

A free Shopify **development store does not work** for "Try it". Such a store always has a password page, and Shopify sends the agent there instead of to the catalogue. The agent then says the store is closed. The same is true of a real store that has not opened yet.

## Turning it on for one shop

1. Apply `supabase/migrations/20261225230000_online_agent.sql`.
2. Set `THREADFLO_ONLINE_AGENT` to the business's id. Several are separated by commas. There is no "all". Set `THREADFLO_ONLINE_AGENT_KEY` (a new OpenAI key with a monthly limit) and `CRON_SECRET` (any long random text).
3. Publish the theme block: [shopify/README.md](../../shopify/README.md).
4. The owner sets it up, tries it, turns it on, and switches the block on in the theme editor.

To stop it: the owner's switch, the theme editor, disconnecting Shopify, or clearing the setting. Each works alone. The button can stay visible for up to a minute.

## Tests

`npm run test:online-agent` (rules, the written replies, the real migration in an in-process Postgres, and the public address end to end). `npm run test:online-agent:browser` (the chat in a real browser on a made-up store).

All 244 migrations were also applied in order to a real Postgres 16, with 40 connections at once: no deadlock, and the month's limit held.

Not tested: a real store, the real AI, a real order, the theme block inside Shopify, the daily timer on Vercel.

## What "in the shop now" needs

1. Shopify's products read into Threadflo: the reader in draft pull request 189, its database update, and `THREADFLO_SHOPIFY_COMMERCE=1`.
2. Each Shopify size matched to a Threadflo item by the owner: `THREADFLO_SHOPIFY_VARIANT_REVIEW=1`.
3. **One Threadflo item for each colour and size.** An item can be matched to one Shopify size only, so if one item holds S, M and L, the agent can know about one of them. The item import has Colour, Size and Parent code columns for this.

Without these the agent still answers from the store's own catalogue and rules, and never says what is in the shop.

## Known gaps

- **Plain and personalised cannot both be matched.** When one item is sold on Shopify both plain and personalised, only one of the two can be matched to it, and the chat says nothing about the other being in the shop. If the owner matches the personalised one, the chat would call it ready although it still has to be made. "Made after you order" goes by the piece's name, not by the choice.
- **The fee needs the hidden code to reach the order.** A shop that uses another company's checkout, like Shiprocket's, has to be tried with one real order first.
- One piece in the shop can be sold at the counter while a shopper is ordering it.
- Orders in rupees only. Only the first 25 lines of an order are read.
- A piece sent more than 37 days after it was ordered never settles, so it brings no fee.
- A new web address for the store works after the next daily reading.
- The bag number at the top of the shop's page does not change until the page reloads.
- Shopify's App Store asks that customer data collected on the store can be seen in Shopify's admin. A public app needs that, and Shopify's three privacy webhooks.
