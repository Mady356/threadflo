# A little more from Shopify, and four agents that use it

Status: **proposed, built for review, off for everyone.** Part of [connection-agents.md](connection-agents.md). Tried on a made-up shop only. The database update `20270101120000_shopify_more_reading` is not applied anywhere. Drawings: Figma sections AC3 and AC4.

## What each one does

| | 4 · Custom orders to make | 6 · Not on your website | 7 · Listing check | 8 · Why pieces come back |
|---|---|---|---|---|
| **Says** | "4 custom orders to make · Oldest ordered 2 days ago" | "14 pieces are not on your website · Finished, in the shop, no listing matched" | "Online listing · One photo · no description · XL sold out" | "Too small · said online · Navy / M · orders #1012 and #1020 · 2 pcs" |
| **Where** | Production, Jobs. Opens a list, then a page for each order. Also a row on the online order | Items. Opens a list | An item's page | An item's Returns page, beside the counter's reasons. Its own list of every item |
| **Reads** | What was asked for on an order line | Stock here, and which items are matched | Photos, description, status and sold-out choices | The reason chosen, the order number and the item |
| **Silent when** | No custom order waits | Nothing is missing, or no item is matched yet | Nothing it read is lacking | The permission is not there, or no reason was given |
| **Never** | Starts a job or messages anyone | Puts anything on Shopify | Edits a listing | Accepts, refuses or refunds a return |

**Starting numbers.** Each is a first guess of ours, and the shop cannot change them yet: 7 calls fewer than **3 photos** few, as the file version does. 8 looks back **180 days**, as the counter's reasons do. 4 keeps at most **10 answers a line and 200 characters each**.

## What is read, and when

The usual Shopify reading is unchanged, question for question, while none of these is on. A test holds the queries to what they were. When one is on, separate questions are asked beside the usual ones (`lib/integrations/shopify/commerce-extras.ts`). All of them only read.

| Read | For | Kept |
|---|---|---|
| Tracking number, courier and date of sent orders | Any agent here, and every agent whose home is Delhivery | `channel_orders.tracking` |
| What was asked for | 4 | `channel_custom_lines`, until the piece is sent |
| Photos counted, length of the description, status, choices Shopify will not sell | 7 | `channel_listings` |
| Reason for each returned line | 8, only with `read_returns` | `channel_return_reasons` |

The first read after one is switched on goes through the last 60 days again. Listings are read once a day with the products. If Shopify refuses returns, orders still arrive.

**What was asked for** is a customer's own words, so:

- Only for lines still to send. The database removes the words in the same step that an order becomes sent, cancelled or deleted, or that the owner switches this off. Disconnecting removes them too.
- Left out: names that start with an underscore (apps' own data), boxes called phone, e-mail, address or PIN code, e-mail addresses, links, six or more digits in a row, and nine or more digits with only spaces or dashes between. The page says when something was left out.
- Shown on the custom order's own page only, to staff who can see online orders. Never in a list, a count, a search, a log or an error.

An item counts as custom when at least one answer is left after that. Shops that use the same boxes for something else, such as a gift message, will see those orders here too.

## For the founder to decide

1. **Keeping customer-typed words.** Agent 4 keeps what a customer typed, which can be a person's name to print on a cap, for as long as the order is unsent. Is that acceptable? If not, leave 4 off: nothing else needs it. The Connect Shopify screen does not mention it yet. Which level of Shopify's protected customer data this text needs could not be confirmed.
2. **Asking Shopify for returns.** Agent 8 says nothing until Threadflo asks for `read_returns`. To ask: add `read_returns` to the app's permissions in Shopify (its settings are on Shopify's side; `shopify/` holds no `shopify.app.toml` until someone links it, and then it goes under `[access_scopes]`), and to `SHOPIFY_SCOPES` in `lib/integrations/providers/shopify.ts`. Every connected shop then has to allow it once. The Connect Shopify screen must say so first. None of this was done.

## How it differs from the drawings

| Drawing | Built | Why |
|---|---|---|
| 6: "draft ready", "Open Listing Studio" | "has a photo" or "needs a photo", and "Match products" for an owner | Listing Studio is not wired to stored items |
| 6: "no listing" | "no listing matched", and how many Shopify choices are still unmatched | One of those may be the same piece |
| 7: "no size chart" | Left out | Shops keep it in the theme, an app, a photo or the description. Nobody can tell from the listing that it is missing |
| 7: nothing on status | "Still a draft", "Archived in Shopify" | Read anyway, and the most useful thing to know |
| 8: "5 pcs · 2 from online orders", "Four of five were too small" | The counter's own numbers and advice stay as they are | An online return may also be written at the counter, and would count twice |
| 8: only on an item | Also a list of its own | The item's Returns page exists only when something came back at the counter |
| 4: "Start a job" | Opens the existing screen empty | Filling in a piece there saves a draft by itself, before staff have decided |
| 4: two buttons | "Open the order" as a row under "More" | To get back to the order |
| 7: the row opens nothing | It opens the product's page on the shop's website, in a new tab | The address (`channel_product_pages`) is read once a day with the products, while 7 or 27 is on. It is opened at the shop's myshopify.com address, which Shopify keeps connected and sends on to the shop's main one ([Shopify](https://help.shopify.com/en/manual/domains/domain-type/change-primary-domain)). For a draft, or a product that is not on the website, the row opens nothing |

4 is not gathered by "Orders that need you": the drawing does not list it, and it has its own row on Jobs.

## Limits

- Threadflo does not know which job is for which order. A custom order stays in the list until Shopify says it was sent.
- 6 leaves out an item that has no colours or sizes of its own, because it cannot be matched to Shopify today. It also leaves out cloth and anything not counted in pieces or sets. Several sizes held in one item count as one: matched or not.
- 7 sees a choice as sold out only if Shopify counts it, has none, and does not sell beyond that. Photos are counted up to ten.
- 8 reads at most 5 returns an order and 10 lines a return. It counts only returns the shop accepted, and only on orders Threadflo has read (Shopify gives 60 days). A parcel the courier brought back is not a return here.
- An order's first 20 lines are read.

## How it was checked

```
node --import tsx --test scripts/connection-agents-shopify-listings-tests.mts
PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-shopify-listings-db-tests.mts   # not as root
```

The screens were looked at in a browser on a made-up shop, at phone size. **Not checked:** no real shop, no speed test on a large shop. Shopify's field names come from its own pages for version 2026-10 (listed in `commerce-extras.ts`), not from an answer.

**Only a real shop can confirm:** that Shopify accepts these six questions at their size. What shops' apps put in a custom line's boxes. Whether an order's changed time moves when a return is added; if it does not, a later return is missed. Whether Shopify gives its newer reasons, its older ones or both.
