# Bring a shop across from Vyapar

**More → Settings → Import / export → From Vyapar.** Off until `THREADFLO_VYAPAR_IMPORT=on`. No database change.

A merchant who already uses Vyapar has their items, customers and suppliers in it. This reads them from a Vyapar backup, so nobody types them again.

## What the merchant does

1. In Vyapar, open the menu, choose Backup/Restore, and save a backup on the phone or computer. Making a backup is free. The button names differ between versions.
2. In Threadflo, choose that file. Its name ends in `.vyb`.
3. Choose the lists, and say whether the sale prices include GST. The question shows one of their own items, because a wrong answer changes every price.
4. Look at what is new, what is already there and what needs a look. Then add them.

They can do it again later. Rows that are already in Threadflo are left alone, and only new ones are added.

## What comes across

| From Vyapar | In Threadflo |
| --- | --- |
| Item name, code, category, unit, HSN | The same. The category "General" becomes no category. An HSN that is not 4, 6 or 8 digits is left out and shown. |
| Sale price | The price the customer pays, with GST. If the merchant says GST is not included, the item's own rate is added. An item with no rate comes without a price, and is shown. |
| A party with a sale or money in | Customer |
| A party with a purchase or money out | Supplier. Someone with both becomes both. |
| A party with neither | The merchant chooses: leave out (the default), customers or suppliers. |
| Phone, address, GSTIN, state | The same. A phone or GSTIN that Threadflo would refuse is kept in the note. |

**Stays in Vyapar:** old sales and purchases (the count is shown), what the shop paid, item photos, services, expense items and hidden items.

**Stock and balances** are not brought in (HQ decision BRG-007). The merchant can save them as a sheet, count the shelves and agree the balances.

## Privacy

The backup is opened by the page, on the merchant's own phone or computer. It is never uploaded. Only the chosen lists are sent, to the import that already exists (`/api/workspace/master-imports`, owners and admins only). Nothing is saved until they press Add.

## How it works

| File | Job |
| --- | --- |
| `lib/vyapar/backup.ts` | Opens the `.vyb` (a ZIP) and finds the shop's file inside |
| `lib/vyapar/sqlite.ts` | Reads tables from that file. Read-only, tested against SQLite itself |
| `lib/vyapar/shop.ts` | Finds items, people and counts in the tables |
| `lib/vyapar/lists.ts` | The merchant's choices, and the lists they make |
| `lib/vyapar/bring.ts` | Checks and adds the lists in parts of 200. If the connection drops or the page closes, the same backup carries on where it stopped |
| `components/threadflo/vyapar/VyaparImport.tsx` | The screens |

`npm run test:vyapar-import` runs the tests on a made-up shop.

## Not proven yet: a real backup

Vyapar does not publish how its file is laid out. The names we look for (`kb_items`, `kb_names`, `kb_transactions` and so on) come from what is public about it, not from Vyapar and not from a real shop's file. So:

- A backup we cannot open, or one without those tables, is refused. The merchant can copy the table and column names for us. They hold no items, people or amounts.
- Vyapar marks each price as with or without tax using a number we cannot explain, so the merchant is asked once for each kind.
- We do not know which way round its balances run, so the shop's own buyers and sellers decide it.

**Before turning it on:** install Vyapar, add three items (one priced with tax, one without), two parties, one sale and one purchase. Make a backup, bring it in, and compare every line with Vyapar. Never use a real shop's backup for this without the shop's agreement, and never put one in the repository, Slack or HQ.
