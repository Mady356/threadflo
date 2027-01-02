# Adding an item by the barcode already on it

Off by default. **More > Items > New item** (and **Add variant**) gets **Scan the barcode on it**. Staff scan once and type the details once; after that the existing scanner finds the item from the brand's own barcode.

| The barcode | What happens |
| --- | --- |
| New | It is kept with the item. Staff type the name and, if they have it, the HSN code. |
| Already on an item of this branch | The item's name and a button that opens it. No second item. |
| Already on an item of another branch | Staff are told so, without the item's name. |
| Wrong check digit, or not 8, 12, 13 or 14 digits | Refused. Scan again. |

The barcode identifies the item or variant. It is not a piece label: pieces tracked one by one still need their own, and no stock is created. The HSN code is a suggestion; nothing goes on a GST bill until an owner or manager confirms GST, as before.

Not covered: adding a barcode to an item that is already saved.

## Turning it on

1. Apply `supabase/migrations/20270101080000_item_barcodes.sql`. It is safe to apply first. **Without it, a scanned barcode would not be saved.**
2. Build with `NEXT_PUBLIC_THREADFLO_BARCODE_ITEMS=1`.

`npm run test:item-barcodes` runs the real SQL in an in-process Postgres. Still open: a real phone.

## Filling the name and HSN from DataKart (on hold)

Maadhavan put this on hold on 1 January 2027, because little of the pilot shop's stock has a brand barcode. Nothing is built. What GS1 India's pages said that day:

- [Solution providers](https://www.gs1india.org/datakart/datakart-for-solution-providers) register with PAN, GST registration, company registration, proof of company status, two years' audited balance sheets and a fee. The page has no amount.
- Their [agreement](https://www.gs1india.org/wp-content/themes/gs1/assets/images/Terms-Conditions-for-Registering-as-GS1-India-Solution-Provider.pdf) gives access by API only from allow-listed IP addresses (1.5) and for one year (clause 3). It allows use inside our own software (5.2) and forbids reselling, distributing or sharing the data (5.3). GS1 India does not answer for its accuracy (5.5).
- [Retailers](https://gs1india.org/datakart/datakart-for-retailers) can get their own login, and HSN codes are listed as a benefit.
- Not published: the API itself, and how many clothing barcodes it covers.
