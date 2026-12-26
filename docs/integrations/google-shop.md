# Show a shop's stock on Google

**More → Connections → Google.** Off until `THREADFLO_GOOGLE_SHOP` names the business. Needs one database change: `20261226030000_google_shop.sql` (two new tables, nothing existing is touched).

Someone nearby searches Google for "maroon silk saree". Google can show them a piece this shop has: its photo, its price and that it is in the shop today. Google calls this **free local listings**. It is free and is offered in India.

## What the merchant does

1. **Chooses items.** Nothing is shown until they pick it. An item needs a photo, a price and a piece in the shop. The rest are counted with the reason.
2. **Checks the names.** A buyer should read "Maroon silk saree", not "KL/2231". Threadflo offers a name from the item's own name, or from its colour, fabric and category. A name that still looks like a code has to be written by a person.
3. **Says what counts as the shop.** Only pieces in those places are "in the shop".
4. **Connects Google once** (below), best with one of us beside them.

After that it looks after itself. Google reads the two links about once a day, so a sale or a new price can take a day to show.

## What Google gets, and never gets

| Google gets | Google never gets |
| --- | --- |
| Photo, name, category, colour, size, fabric, occasion | How many pieces there are |
| Price with GST, the same one a sale would use | What the shop paid, or its wholesale prices |
| In the shop, only a few left (1 or 2), or not in the shop | Suppliers, job workers and item codes |
| The branch's name and store code | Customers, sales, or any Threadflo id |

Photos are turned upright and made smaller, and the place and time a phone writes inside a photo are removed. A photo stops opening within an hour of the item being taken off.

## Connecting Google

The shop needs a Google Business Profile that Google has verified. Use the same Google account throughout. Google sometimes renames these menus.

1. **Store code.** In the Business Profile: menu → Business Profile settings → Advanced settings → Store code. Type the same code in Threadflo.
2. **Google Merchant Center** (merchants.google.com). Create the account and add the shop from its Business Profile.
3. **Free local listings.** Settings → Add-ons → Free local listings → India. For the product page, choose "Product pages without in-store availability". Google then makes a page for each item, so the shop needs no website.
4. **The items link.** Products → Add products → Add products from a file → Enter a link to your file.
5. **The stock link.** Settings → Data sources → Supplemental sources → Add local inventory → from a file → Enter a link to your file. Do this a day after the store code, because Google needs up to 24 hours to see it. Use the same country and language as the items link.
6. **Inventory check.** In Free local listings, press Request inventory verification. Google writes to the contact and may ask for photos of pieces with their price tags. The prices on the tags must match Threadflo.

## Rules that are easy to break

- **A file is whole or not sent.** If one read fails, Google gets "try again later" and keeps yesterday's list. Half a file would take half the shop off Google.
- **An item keeps its Google id** when it is renamed, taken off and put back. A new id would lose its history with Google.
- **Stopping sends empty files.** Google drops the items in about a day. Removing the business from the setting does the same.
- **No `robots.txt` that blocks these addresses** on the app's domain, or Google cannot open the photos.
- We send no brand and say so (`identifier_exists: no`), because most pieces have none and Google says not to guess.
- From 31 January 2027 Google refuses photos under 500 × 500. Threadflo already leaves them out.

## Files

| File | Job |
| --- | --- |
| `lib/google-shop/items.ts` | What a branch can sell, by the same price and stock rules as a sale |
| `lib/google-shop/model.ts` | Names a buyer can read, and why an item waits |
| `lib/google-shop/feed.ts` | The two files |
| `lib/server/google-shop.ts` | Reads, changes, and the public side |
| `app/shop-feed`, `app/shop-photo` | The only addresses that open without signing in (`middleware.ts`) |
| `components/threadflo/connections/GoogleShop.tsx` | The screens |

`npm run test:google-shop` runs the tests.

## Not proven yet

It has not been tried with a real Google account. **Before a merchant uses it:** run it for one shop of our own, with five items, and see each one appear in Google Merchant Center without an error, then on Google. Check that "missing brand" is only a warning there.

Sources: [free local listings and countries](https://support.google.com/merchants/answer/14615117), [item file](https://support.google.com/merchants/answer/14779112), [stock file](https://support.google.com/merchants/answer/14819809), [adding a file by link](https://support.google.com/merchants/answer/12158380), [adding local inventory](https://support.google.com/merchants/answer/14684743), [pages made by Google](https://support.google.com/merchants/answer/14869424), [set-up steps](https://support.google.com/google-ads/answer/16241616), [brand](https://support.google.com/merchants/answer/6324351), [identifiers](https://support.google.com/merchants/answer/6324478). Read on 25 December 2026.
