## When to use these

Use them when the merchant asks which products are being made, what is with a karigar, when pieces are due, or how many pieces are in the shop according to Threadflo.

## How to read the answer

- `inShop` is the number of free pieces in all the merchant's shops. `null` means nobody has counted them. It does not mean none.
- `noSize` is pieces with no size or colour written. They may or may not be this product's choices.
- `withKarigar` is pieces being made. `null` means it is not known. If `maybeMore` is true, say "at least".
- `due` is the last day one of those pieces is due. `null` means no due date is written. Never guess one.
- `matched` of `choices` says how many of the product's choices are counted here. Say so when it is not all of them.
- If `more` is true, there are more products than the ones listed.
- These numbers are Threadflo's, not Shopify's own stock. Nothing here can change either.
