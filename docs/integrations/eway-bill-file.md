# E-way bill file

**Sales → an issued delivery invoice → E-way bill.** Off until `THREADFLO_EWAY_FILE=on`. No database change.

threadflo makes the file that the government portal's own **Generate Bulk** page takes. The shop uploads it with its own login and types the 12-digit number back. threadflo never signs in to the portal, never asks for its password, and never says an e-way bill exists before the number is in.

## What it does

- Reads the invoice as it was issued: `lib/eway/source.ts` takes the saved tax snapshot (paise) and works nothing out again.
- Asks only for what the invoice lacks: PIN and town at both ends, and how the goods travel. A PIN already in the address is filled in. The shop's own PIN, town and usual transporter are remembered on that device; nothing about a customer is.
- Checks first what the portal would refuse (`ewayProblems` in `lib/eway/file.ts`): number format, 180 days, PIN against state, vehicle number, transporter ID, receipt details, distance.
- Makes the file on the device (`ewayFile`). Managers and owners only, like recording the number.
- The number goes into `sales_eway_evidence` through the route that was already there. Once it is in, no file is offered.

## Choices worth knowing

| Case | In the file |
|---|---|
| Customer without a GST number | `URP` |
| Rounding, and a service on the same invoice | `OthValue`, so the total is the one printed on the invoice |
| A transporter will add the vehicle | mode, vehicle and receipt number blank, as the portal's rule 25 asks |
| Distance left blank | `0`: the portal uses its own PIN-to-PIN distance. Both PINs the same: the distance is asked for |
| Unit the portal does not list | `OTH` |
| Name or address with no English letters | refused, with the reason |

## Before switching it on for a shop

1. **Upload one real file.** Nobody has yet. The field names come from a published example of a file the portal had read, the rules from the portal's API pages. `EWAY_FILE_VERSION` (`1.0.0621`) is **not confirmed**: if the portal turns the file down for its version, change that one line.
2. **A CA looks at the first few**, above all the limit inside a state, which the app does not decide: it says to check.

## Not covered

- Goods sent to a karigar or job worker. The portal wants a delivery challan with a number, value and HSN, and threadflo has no such document yet.
- Invoices that need an e-invoice. Those stay drafts in threadflo.
- Goods leaving from another state than the shop's GST number, returns and exchanges.
- Changing the vehicle, extending or cancelling: on the portal.

Portal rules: <https://docs.ewaybillgst.gov.in/apidocs/version1.03/generate-eway-bill.html>. Checks: `npm run test:eway-file`.
