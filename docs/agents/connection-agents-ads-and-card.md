# Adverts for sold-out pieces, and a card inside Shopify

Status: **proposed, built for review, off for everyone.** Agents 27 and 9 of [the list](connection-agents.md). The database update `20270101160000_adverts` is not applied anywhere. Drawings: Figma sections AC10 (27) and AC4 (9).

## 27 · Adverts for sold-out pieces

**Says**, on an item's page, to an owner or admin: "Advert running · ₹640 spent yesterday · XL is sold out". A tap opens a list of every such advert, and from there "Open your adverts in Meta" (`https://www.facebook.com/adsmanager`). The same list opens from the agent's own page.

**Reads from Meta**, with `ads_read` and two questions only (`lib/integrations/meta-ads/adverts.ts`): what each advert spent yesterday, and for the running ones the address they open. Kept: the advert's id, its name, the spend, the currency and the product page. Nothing about who saw it.

**Reads from Shopify**, once a day with the products: the address of each product's page (`ThreadfloProductPages`, in `commerce-extras.ts`). It was not stored before. The listing check (7) opens it too, so it is read while either is on. Needs no new permission.

**When it reads Meta.** Whenever an owner opens the Meta ads screen, and on the shared timer between 6 and 7 in the morning, India time (`readAdvertsDue(until)` in `lib/server/connection-agents/readers/meta-adverts.ts`, called from `readers/timer.ts`). Once a morning is enough, because what an advert spent yesterday does not change. The timer part was added when this branch was joined to the base.

**Silent when** any of these is true:

- The advert opens anything but one product page of the connected shop: the home page, a collection, WhatsApp, several products, a whole catalogue, or a post whose address Meta does not give.
- The product has no matched item, or the shop does not sell that size online.
- A piece exists with no size written. It may be the one, so the size is not called sold out.
- Nobody ever counted the item. That is not the same as none.
- Another shop of the business has a piece.
- The advert account is not in rupees. Then Meta is not even asked.
- Shopify is not connected.

**Never** pauses, edits or creates an advert. **Starting numbers:** none the shop can change. One read asks Meta at most 15 questions (500 adverts that spent, 500 running). Anything beyond is left out.

An advert paused after the last read is still listed until Meta is read again. The list says when that was. What was read stays stored until the next read or until Meta is disconnected, also if the owner switches this off.

## 9 · Inside Shopify: a trial

**Nothing of this has run inside Shopify.** The endpoint is tested. The card and the Sidekick files were only written from Shopify's pages.

| Part | Where | State |
|---|---|---|
| What the card asks | `POST /api/shopify-card`, `lib/server/connection-agents/shopify-card.ts` | Built and tested |
| Checking Shopify's signed token | `lib/integrations/shopify/session-token.ts` | Built and tested, on tokens we signed ourselves |
| The card | `shopify/extensions/pieces-card/` | Written only |
| For Sidekick | `shopify/extensions/pieces-for-sidekick/` | Written only |

**The card says**, for the product open in Shopify: pieces in the shop, pieces with a karigar and the last day one is due, and "Open in Threadflo". Pieces in the shop follow the rule Sell uses. Pieces with a karigar are counted by agent 2's own code. All the business's shops are added up, because nobody in Shopify has chosen one.

**The endpoint answers** only when Shopify's token is good, its shop is connected to exactly one business with this on, and the question is about a product. Everything else gets the same 404. It gives counts, dates and Shopify's own product id. No customer, order, price or karigar's name. What is not known is `null`, never zero. Only the time of the last question is kept, and shown beside the agent's name in the list.

**In Threadflo** it adds no line.

### Both are switched off by a file name

Shopify's tools publish every extension that has a `shopify.extension.toml`. Publishing the online agent would have published these too, to every shop with the app. So their settings files end in `.off`. That Shopify's tools skip such a folder is our reading of how they look for files, not something we tried.

### How to try it, on Threadflo's own test store only

1. Apply the database updates to a test database, set `THREADFLO_CONNECTION_AGENTS` for the test business, connect the test store, match one product, and turn on "Inside Shopify".
2. Use a **separate test app**, not the live one: publishing also publishes the app's settings. Its client id and secret must be the ones the test server has.
3. In a copy of `shopify/`, run `npx @shopify/cli@latest app config link` and choose that app.
4. In `extensions/pieces-card`, rename `shopify.extension.toml.off` to `shopify.extension.toml` and run `npm install` there. Change the address at the top of `PiecesCard.jsx` to the test server.
5. Run `npx @shopify/cli@latest app dev`, press `p`, and open the card's preview link. In a shop, staff must add and pin the card on a product page themselves.
6. Look for: the two counts beside the same item in Threadflo; the words for a product that is not matched; "Nothing from Threadflo for this shop" after the agent is turned off; "Last asked" in Threadflo.

**The trial fails if** Shopify does not offer the card to an app that is not on its App Store, or to one that does not open inside Shopify; if it gives the card no token; if the browser refuses the question; or if staff do not pin it.

**Sidekick after that.** Its file format is clear, so the files are there. Two things stand in the way, both on [Shopify's page](https://shopify.dev/docs/apps/build/sidekick/build-app-data): "The legacy OAuth install flow doesn't work for Sidekick tools", and that is how Threadflo signs in; and `shopify.app.toml` must hold an `extensions_summary`, or publishing fails. It also wants an answer within a second, which was not measured.

## For the founder to decide

1. May everyone who can open products in a shop's Shopify see piece counts and due dates? They need no Threadflo sign-in, and the token does not say what they may see in Threadflo.
2. Meta is now read by the timer each morning, so that 27 does not depend on somebody opening the Meta ads screen. Say if it should not be.

## How it differs from the drawings

- 27: the row opens our list, and the list opens Meta. The row itself stays as drawn.
- 9: "Shopify sells 6" and "Shopify sells 1 more than…" are left out, because the card gives counts of pieces only and Stock differences already compares them. "Open in Threadflo" opens Items, not the item, because the answer holds no Threadflo id.

## How it was checked

```
node --import tsx --test scripts/connection-agents-ads-and-card-tests.mts
PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-ads-and-card-db-tests.mts   # not as root
```

For 27 and the page of 9, its screens were looked at in a browser on a made-up shop, at phone size, and the card's question was asked with a token we signed. **Not checked:** no real Meta account or Shopify shop. The card's file was only parsed, not built.

**Only a real account can confirm:** that Meta accepts the two questions as written, above all the one that asks for an advert's address inside its creative (the field names are on Meta's pages, the exact nested question is not); how many real adverts give an address at all, since those made from an existing post may not; that Meta's "yesterday" is India's, which holds only when the advert account is on India time; and that Shopify's product address carries the shop's own domain.
