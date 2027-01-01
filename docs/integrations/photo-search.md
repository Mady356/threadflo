# Find from a photo: the closest pieces a shop has

**Sales → Sell → the scan button → Find from a photo**, **More like this** on an item's page in Sell, and **Purchase → Check a piece** for the people who run the shop. Off until `THREADFLO_PHOTO_SEARCH` names the business and `THREADFLO_PHOTO_FINGERPRINT` chooses a model. Needs one database change: `20270101100000_photo_search.sql` (two new tables and three functions, nothing existing is touched).

A customer shows a picture on her phone and asks "do you have something like this?". The salesperson takes a photo of it and sees the closest pieces the shop has, with the price of each and where it is. As she talks, he taps what she says, such as another colour or a lower price, and sees at once what the shop has for it. The owner uses the same thing the other way round: a photo of a piece at an expo, against what is already in stock and how it sold.

None of these screens is in Figma yet. They use the Sales card and the layout of the picks screens as they are.

## What the salesperson does

1. **Taps the scan button** in Sell. There is one button for both jobs: the camera opens as it does for a label, and **Find from a photo** under it takes the picture the camera is showing. He pulls the box round the garment, and only the part inside the box is sent. **Another photo** lets him choose one she sent instead. With no camera, the same button goes straight to taking or choosing a photo.
2. **Sees the closest pieces**, closest first: photo, name, colour, fabric, price, how many are here or that it is in another place, and the other colours the same design comes in.
3. **Taps what she says.** Each choice shows how many pieces it leaves, before it is tapped:
   - the kind, when the closest pieces are of more than one kind;
   - the colour: as in the photo, any colour, or colours she names. **Other colours** lists every colour, so one the shop has none of can still be named;
   - a price limit: three that split what is there, the limit already set in Sell, or one typed in;
   - only what is here, and behind **Fabric and work**, those two.
4. **When nothing fits all she asked, the screen is not left empty.** It says "None fit all of that. Showing the closest." and shows the pieces that have the most of what she asked, closest first. A lehenga in green, with no green lehenga in the shop, shows the lehengas there are. Teal and only here, with the teal one in the store room, shows that one.
5. **Taps More like this** on any piece: its own other colours first, whatever their photos look like, then the closest of the rest. Going back returns to the same place in her list.
6. **Opens a piece** as in Sell and adds it to the bill. What was found is still there on the way back, and the piece says "On the bill".
7. **Taps Nothing here fits** to save what she asked for with the visit, in words he can change first.

## More like this, from Sell

An item's page in Sell has **More like this**, with no customer's photo needed. It shows that item's other colours, then the pieces that look closest, with the same choices to narrow them. Started from a design before a colour is chosen, it shows the colours of that design first.

The strip at the top is the item it started from, and opens it. The picture there is the one the others were compared with: the item's own photo, or its design's, or one of its colours' when neither has one. In that last case there is no colour to keep to, so **Same colour** is not offered and only the look of the design is compared.

Nothing is recorded for this. Only a search from a customer's photo is counted in what customers showed.

## What the owner does

**Purchase → Check a piece**, for an owner, admin or manager. A photo of a piece he might buy gives the twelve closest pieces the shop has, and for each: how many there are, since when, how many sold in the last 90 days, and what was last paid for it. The last is shown only to people who may see buying prices.

Below it, **What customers showed** in the last 30 days: how many photos, and by kind and colour how often each was shown and how often staff said nothing fitted. A colour a customer named is written as it is. A colour the app guessed is written as "looks red".

It states what happened. It forecasts nothing and does not say whether to buy.

## What is kept, and what is not

| Kept | Never kept |
| --- | --- |
| For each item photo: two lists of numbers (its fingerprints), and which photo they were made from | Her photo, or anything made from it |
| For each search, for 180 days: the day, who searched, what staff tapped, how it went, and a guessed colour | Her name, her number, or the visit |
| What staff chose to save with the visit under Nothing here fits, as any other request | The owner's photo of a piece, or that he looked |

The guessed colour is the colour most of the closest pieces share by the shop's own records, and only when three of the five closest agree. It is kept apart from what staff tapped.

## How it decides what is close

- **Two fingerprints for each item photo**: the photo as it is, and the same photo with the colour taken out. The second is what finds a design in another colour.
- **The phone gets the 120 closest pieces by either fingerprint.** Every choice after that is worked out on the phone, so it answers at once and costs nothing more.
- **As in the photo** counts the colour fingerprint 6 and the other 4. **Any colour**, or a colour she names, counts only the design. The owner's check counts the design 7 and the colour 3. These numbers are first guesses. None has been measured.
- **When nothing fits it all, the kind counts for more than everything else together**, and being here counts least, since a piece in another place can be fetched. Price, colour, fabric and work count the same as each other. These weights are first guesses too.
- **It never says two pieces are the same.** The line above the pieces says "3 of 40 fit", not "3 pieces like this". How alike they are is for the person looking.
- A design photographed once stands for each of its colours. A piece with none left to sell is not shown. Pieces with a karigar or on the way do not count as the shop's.

## Rules that are easy to break

- **Only the branch's own stock and photos**, in the database functions and again in the code that reads the items.
- **Buying prices only for people who may see them** (`seesBuyingPrices`). The database is asked for them only then.
- **Her photo goes to the fingerprint provider and nowhere else.** It is not stored, logged or sent to the photo reader.
- **Only the person who searched can say how it went.**
- **The model's name is kept with every fingerprint**, so numbers from two models are never compared. Change the name when the model, its size or the way a photo is prepared changes. The old fingerprints are then made again.
- **`sample` is not a model.** It is a small sum for trying the screens and for the tests, and it never answers in production.
- **Item photos are made ready while one of the two screens is open**: the newest items every time, the whole list once a day on that phone. There is no timer. A shop's first time takes a while, and a search works meanwhile on what is ready.
- **With no business named, no screen shows it and the database is not asked.** The code can go live before its tables do.
- **The scanner is shared.** `components/os/ProductCodeScannerDialog.tsx` is also the scanner for Purchase and stock. It shows the extra button only when it is given `photo`, and only Sales gives it, and only for a business that has this. Scanning a piece for a line already on the bill does not show it.
- **A photo that became ready after More like this answered is picked up by itself**, once, without moving the list. That happens the first time in a shop and whenever item photos were added since this was last opened.

## Files

| File | Job |
| --- | --- |
| `lib/photo-search/model.ts` | What fits, what is closest, the counts, every message |
| `lib/photo-search/release.ts` | Who has it, and which model |
| `lib/server/photo-fingerprint.ts` | The providers, and how a photo is prepared |
| `lib/server/photo-search.ts` | Search, more like this, getting photos ready, the owner's check |
| `app/api/photo-search` | Sign-in, the switch, the branch, who may do what |
| `components/threadflo/photo-search` | The two screens and the crop box |
| `components/threadflo/sales/SalesWorkspace.tsx`, `SalesPieceScanner.tsx`, `SalesProductDetails.tsx` | Where Sales opens it: the scanner's button and the item page's button |
| `scripts/photo-search` | A made-up shop on an in-process Postgres with pgvector |

`npm run test:photo-search` runs the tests. Prices, stock, names and photos come from the same code as [the shop on Google](google-shop.md) and [picks](picks-link.md).

## Measuring a model on a shop's real photos

The photos stay on the computer they are on. Nothing is committed.

1. `python3 scripts/photos/register.py register.pdf "folder" --kinds S=saree,GH=lehenga --limit 100000` turns a stock register into a folder of photos with tags covered, and `designs.json`, which says which photos are one design in different colours.
2. `npm run photos:alike -- "folder"` fingerprints every photo with the model in `.env.local` and prints how often another colour of the same design is the closest photo, in the closest five, and in the closest ten, with the colour left in and taken out.

This sends the photos to that model's provider. Do it only for a shop that has agreed to that provider.

## Turning it on for one shop

1. Choose a provider and read its terms: a paid plan, that it does not train on what we send, and how long it keeps it. Both founders agree.
2. The shop agrees that its item photos, and the pictures its customers show, are read by that provider. The privacy page says so by itself once a business is named.
3. Measure the model on that shop's photos, as above, and decide whether it is good enough.
4. Maadhavan approves the screens.
5. Apply the database change.
6. Set the provider's key and `THREADFLO_PHOTO_FINGERPRINT`, put the business id in `THREADFLO_PHOTO_SEARCH`, and release.
7. Someone opens Find from a photo and leaves it open until it says how many item photos can be searched.

To turn it off, take the business out of `THREADFLO_PHOTO_SEARCH` and release. Its fingerprints stay until the tables are emptied by hand.

## Not proven yet

- **Neither provider has been called.** Both are written from their documentation, read on 1 January 2027. The first real call may show a wrong field.
- **No real photo has been searched.** The screens were run with drawn pictures and the `sample` sum, which knows nothing about clothes. Whether a real model finds Indian clothes well from a photo of a phone is not known. A study in November 2026 found that the best free fashion model put the exact piece in the first ten for under half of customers' photos (47 in 100).
- The numbers that mix colour and design have not been measured, and there is no cut-off below which a piece is left out.
- The crop box was tried with a mouse and the arrow keys in a browser at 390 and 320 px, not with a finger on a real phone.
- The scanner's picture was tried with a browser's stand-in camera, not a phone's. It is one frame of the camera's moving picture, which is smaller than a photo the phone would take, and whether that is sharp enough for a real model is not known.
- The database change has not been applied anywhere. On a copy of the whole database with pgvector 0.6.0, a search over 20,000 made-up items in one branch took about 150 ms without an index. Production has pgvector 0.8.0.
- Two phones getting the same photos ready at once do the work twice. Nothing breaks, and it costs the provider's price twice.
