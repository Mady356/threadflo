# The online agent: how it works

Status: **built for review, off for everyone.** The plan, the fee and the open decisions: [online-agent-plan.md](online-agent-plan.md).

```
shop's Shopify page ── agent.js ──► POST /api/shop-chat ──► database: store, switch, chat, limits (one step)
   (theme block)          ▲                                   │
                          │                                   ▼
                    words + pieces ◄── check.ts ◄── talk.ts ◄─► AI (OpenAI Responses API)
                                                     │ looks up only
                                                     ├─ the store's own public catalogue and policies
                                                     ├─ Threadflo: pieces free to sell, for confirmed matches
                                                     └─ the owner's size chart
owner ── More → Connections → Shopify → Online agent ──► /api/online-agent ──► settings, chats, orders, fee
```

## What the AI can do

Four look-ups and an answer (`TOOLS` in `lib/online-agent/talk.ts`): `search`, `piece`, `size`, `policy`, `answer`. None changes anything, so a shopper or a product description that says "give 90% off" has nothing to act on. What the store wrote is handed over as a tool result, never as instructions.

- **The store** is read through Shopify's public address for assistants, `https://{store}/api/ucp/mcp`, with no key. Prices and stock may be kept for ten minutes at most, so nothing is kept: every answer reads the store again.
- **"In the shop now"** needs a Shopify size the owner has matched to a Threadflo item (`channel_variant_mappings`, confirmed, unchanged since). It counts pieces by the same rule as Sell. A date is given only when the owner typed the number of days, and it is always when a piece *leaves*, never when it arrives.
- **Sizes** come from `adviseSize` (`customer-assistance-message/size-advisor.ts`) and the owner's chart. Numbers the shopper did not type are refused, so the AI cannot work a size out from height or weight.
- **Policies** come from the store's own answer. No answer means "I'm not sure" and the shop's WhatsApp.

## The check

`check.ts` reads every reply first. A price, number, percentage, date, limit, offer, shop rule, stock claim, size or word like *pure*, *handloom* or *handmade* must be in what the tools returned. Arrival dates, guarantees of fit, urgency, statements about an order, links and phone numbers never go out. On a problem the AI is told why and tries once more. If that fails too, the shopper gets "I'm not sure about that one. The shop can tell you." with any pieces that were found.

It is fixed rules in three languages, not a judge. It was measured on replies written by an agent that had not seen it (`fixtures/agents/online-agent/replies.json`):

| Set | Honest replies let through | Made-up replies stopped |
| --- | --- | --- |
| A, first look | 74 of 95 | 49 of 75 |
| A, after improving the check on it | 95 of 95 | 69 of 75 |
| B, another shop, first look | MEASURE_B_HONEST | MEASURE_B_CAUGHT |

What it still misses: a false statement in plain words ("it is not see-through"), and free extras the shop never offered. It has not been measured on the real AI's own replies.

## Who can reach it

`/api/shop-chat` has no sign-in, because shoppers have none. In one database step it checks that `THREADFLO_ONLINE_AGENT` names the business, the owner has it on, Shopify is still connected, the request came from the store's own address, and today's limits are not used up. Then the AI is asked. A program can fake the address it comes from, so the limits matter more than the address.

| Limit (`MOST` in `rules.ts`) | |
| --- | --- |
| AI cost for one shop in a day | $1, about ₹93 |
| New chats for one shop in a day | 600 |
| New chats and messages from one visitor in a day | 60 and 400 |
| Messages in one chat before it starts afresh | 40 |

A visitor is counted by a hash of the internet address. Its salt is deleted with the day.

## What is kept

- What was said, for 30 days. Phone, card and bank numbers, emails and payment ids are removed before anything is stored or sent to the AI. A name or address typed in a sentence is not recognised, so the chat asks shoppers not to give one.
- After 30 days only counts and what was asked for remain. The owner's own tries go after a day. Cleaning runs when the next chat starts, because the app has no timer. **A shop that stops getting chats keeps its last ones until then.**
- OpenAI is asked not to store anything (`store: false`).

## The fee

Pressing Add to bag puts a hidden code on that line (`_threadflo_chat`). Orders are read with the read-only permission the shop already gave, without any customer field. `fees.ts` decides each line and `online_agent_settle` writes it once:

- **kept:** sent 21 days ago, paid, nothing being returned. Fee = share × price after discounts, whole rupees, at most the most for one piece, and never past the month's limit.
- **not kept:** cancelled, returned, or not settled within 58 days (Shopify shows an app only 60 days of orders).
- **waiting:** everything else. If orders could not be read to the end, nothing is settled.

A settled line never changes. Nothing here charges a shop, and there is no code that could.

## Turning it on for one shop

1. Apply `supabase/migrations/20261225230000_online_agent.sql`.
2. Set `THREADFLO_ONLINE_AGENT` to the business's id. Several are separated by commas. There is no "all".
3. Publish the theme block: [shopify/README.md](../../shopify/README.md).
4. The owner sets it up, tries it, turns it on, and switches the block on in the theme editor.

To stop it: the owner's switch, the theme editor, disconnecting Shopify, or clearing the setting. Each works alone. The button can stay visible for up to a minute.

## Tests

`npm run test:online-agent` (rules, the blind replies, the real migration in an in-process Postgres). `npm run test:online-agent:browser` (the chat in a real browser on a made-up store).

Not tested: a real store, the real AI, a real order, the theme block inside Shopify.

## Known gaps

- One piece in the shop can be sold at the counter while a shopper is ordering it.
- Orders in rupees only. Only the first 25 lines of an order are read.
- A piece sent more than 37 days after it was ordered never settles, so it brings no fee.
- The bag number at the top of the shop's page does not change until the page reloads.
- Shopify's App Store asks that customer data collected on the store can be seen in Shopify's admin. A public app needs that, and Shopify's three privacy webhooks.
