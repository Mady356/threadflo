# More visual comparison — all 124 approved states

The corrected application was captured with isolated fictional HTTP records at **390 × 844**. All **124** source frames were compared individually. There are **162** runtime captures including responsive, error/recovery and source-record checks. This is a scoped visual and functional review, not a pixel-equality or production certification.

The result is **123 visual PASS / 1 visual FAIL**, with **120 functional PASS / 4 functional FAIL**. The visual gap is the annotated photo composition at `2585:5522`; actual photo/region data must be respected. The four functional failures identify the approved future-only pricing behavior that remains **NOT FULLY IMPLEMENTED** for legacy stock. Safe no-stock edits and the existing-stock rejection pass. See the [remaining differences](README.md#discrepancies-and-release-limits).

- [Complete state-by-state parity matrix](parity/MATRIX.md)
- [Interactive full-size Figma/runtime gallery](parity/index.html)
- [Inventory grouped by screen and state](figma-frame-inventory.json)
- [Capture routes, headings, viewports and SHA-256](screenshots/captures.json)
- [Raw browser result and assertions](browser-results.json)
- [Test manifest and logs](CHECKS.json)

Figma contains 32px of illustrative OS status chrome. The application does not manufacture OS chrome. Contact sheets offset the runtime image for comparison and retain its full usable viewport; original PNGs are untouched. Fixed footers have the extra usable web viewport height. The HTML gallery can hide the reference-only strip.

Every capture asserts its intended heading/content, waits for loading, fonts, images and finite animations, and is checked for unexpected runtime errors. The only expected network interruption is the deliberate lost-save-response recovery test. Print selection is captured after the sheet settles and its bounds are checked. Worker directory and detail are separately asserted; their hashes differ:

- `workers`: `c328624fc69c7b4bcb933092948adc048c87bd1fffdd3f3265656e59f1aef2b9` — heading **Job workers**
- `worker-details`: `d8adad5c913b2f62684498a02a8e188f87cdcc2f85da249e048443db1ae55ddd` — heading **Job worker details**

The application was also checked at 320, 360, 412, 768 and 1280px. A focused form in a 500px-high viewport keeps Save reachable. Real software keyboards, physical printing, live providers and hosted merchant sessions remain **NOT VERIFIED**.

## All matched states

Each link opens the original full-size reference or runtime PNG. Verdict notes, limitations and resolutions are in the matrix.

| Figma node | State | Visual | Functional | Matched evidence |
| --- | --- | --- | --- | --- |
| [2567:5372](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2567-5372) | S01 · More home · Connections collapsed (1–3) | PASS | PASS | [Figma](parity/../figma/2567-5372.png) · [Runtime](parity/../screenshots/more-collapsed.png) |
| [2572:8959](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2572-8959) | S02 · Purchase records · searchable register | PASS | PASS | [Figma](parity/../figma/2572-8959.png) · [Runtime](parity/../screenshots/purchase-records.png) |
| [2574:5427](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2574-5427) | S03A · Production records · Orders (default) | PASS | PASS | [Figma](parity/../figma/2574-5427.png) · [Runtime](parity/../screenshots/production-orders.png) |
| [2578:5450](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2578-5450) | S03B · Production records · Issues and receipts | PASS | PASS | [Figma](parity/../figma/2578-5450.png) · [Runtime](parity/../screenshots/production-issues.png) |
| [2578:5458](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2578-5458) | S03C · Production records · Transfers | PASS | PASS | [Figma](parity/../figma/2578-5458.png) · [Runtime](parity/../screenshots/production-transfers.png) |
| [2580:5505](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2580-5505) | S04 · Items · photo-and-code directory | PASS | PASS | [Figma](parity/../figma/2580-5505.png) · [Runtime](parity/../screenshots/items.png) |
| [2582:5514](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2582-5514) | S05 · Item details · Cotton kurta | PASS | PASS | [Figma](parity/../figma/2582-5514.png) · [Runtime](parity/../screenshots/item-details.png) |
| [2585:5522](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2585-5522) | S05B · Item details · Printed dupatta with visual attributes | FAIL | PASS | [Figma](parity/../figma/2585-5522.png) · [Runtime](parity/../screenshots/figma-2585-5522.png) |
| [2588:5538](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2588-5538) | S06 · Variant details · Navy / M | PASS | PASS | [Figma](parity/../figma/2588-5538.png) · [Runtime](parity/../screenshots/variant-details.png) |
| [2592:5546](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2592-5546) | S07 · Barcodes & labels · issued pieces | PASS | PASS | [Figma](parity/../figma/2592-5546.png) · [Runtime](parity/../screenshots/item-barcodes.png) |
| [2594:5571](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2594-5571) | S07B · Print labels · select pieces | PASS | PASS | [Figma](parity/../figma/2594-5571.png) · [Runtime](parity/../screenshots/label-selection.png) |
| [2598:5617](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2598-5617) | S08 · Pricing & tax · Cotton kurta | PASS | PASS | [Figma](parity/../figma/2598-5617.png) · [Runtime](parity/../screenshots/figma-2598-5617.png) |
| [2598:5711](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2598-5711) | S08B · Edit default price · Navy / M | PASS | FAIL | [Figma](parity/../figma/2598-5711.png) · [Runtime](parity/../screenshots/figma-2598-5711.png) |
| [2598:5782](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2598-5782) | S08C · Pricing & tax · default price saved | PASS | FAIL | [Figma](parity/../figma/2598-5782.png) · [Runtime](parity/../screenshots/figma-2598-5782.png) |
| [2598:5841](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2598-5841) | S08D · Edit default price · Navy / L | PASS | FAIL | [Figma](parity/../figma/2598-5841.png) · [Runtime](parity/../screenshots/figma-2598-5841.png) |
| [2598:5889](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2598-5889) | S08E · Pricing & tax · Navy / L price saved | PASS | FAIL | [Figma](parity/../figma/2598-5889.png) · [Runtime](parity/../screenshots/figma-2598-5889.png) |
| [2603:5729](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2603-5729) | S09 · Stock & movements · Navy / M | PASS | PASS | [Figma](parity/../figma/2603-5729.png) · [Runtime](parity/../screenshots/item-stock.png) |
| [2605:5759](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2605-5759) | S09B · Stock journey timeline · Navy / M | PASS | PASS | [Figma](parity/../figma/2605-5759.png) · [Runtime](parity/../screenshots/journey.png) |
| [2611:5789](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2611-5789) | S10 · Stock & movements · All variants | PASS | PASS | [Figma](parity/../figma/2611-5789.png) · [Runtime](parity/../screenshots/figma-2611-5789.png) |
| [2613:5819](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2613-5819) | S10B · Stock & movements · Navy / L | PASS | PASS | [Figma](parity/../figma/2613-5819.png) · [Runtime](parity/../screenshots/figma-2613-5819.png) |
| [2616:5869](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2616-5869) | S11 · Customers · searchable directory | PASS | PASS | [Figma](parity/../figma/2616-5869.png) · [Runtime](parity/../screenshots/customers.png) |
| [2619:5876](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2619-5876) | S12 · Customer details · Meera Shah | PASS | PASS | [Figma](parity/../figma/2619-5876.png) · [Runtime](parity/../screenshots/customer-details.png) |
| [2619:5919](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2619-5919) | S12B · Customer account · Meera Shah | PASS | PASS | [Figma](parity/../figma/2619-5919.png) · [Runtime](parity/../screenshots/figma-2619-5919.png) |
| [2623:5910](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2623-5910) | S13 · New customer · core form | PASS | PASS | [Figma](parity/../figma/2623-5910.png) · [Runtime](parity/../screenshots/figma-2623-5910.png) |
| [2623:5922](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2623-5922) | S13B · New customer · matching phone | PASS | PASS | [Figma](parity/../figma/2623-5922.png) · [Runtime](parity/../screenshots/figma-2623-5922.png) |
| [2623:5934](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2623-5934) | S13C · Customer details · just created | PASS | PASS | [Figma](parity/../figma/2623-5934.png) · [Runtime](parity/../screenshots/figma-2623-5934.png) |
| [2624:5988](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2624-5988) | S13D · New customer · tax details expanded | PASS | PASS | [Figma](parity/../figma/2624-5988.png) · [Runtime](parity/../screenshots/figma-2624-5988.png) |
| [2625:6022](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2625-6022) | S13E · Edit newly created customer · Nisha | PASS | PASS | [Figma](parity/../figma/2625-6022.png) · [Runtime](parity/../screenshots/figma-2625-6022.png) |
| [2625:6089](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2625-6089) | S13F · Customer details · saved record | PASS | PASS | [Figma](parity/../figma/2625-6089.png) · [Runtime](parity/../screenshots/figma-2625-6089.png) |
| [2629:6107](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2629-6107) | S14 · Employees · searchable directory | PASS | PASS | [Figma](parity/../figma/2629-6107.png) · [Runtime](parity/../screenshots/employees.png) |
| [2632:6107](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2632-6107) | S15 · Employee details · Ananya Rao | PASS | PASS | [Figma](parity/../figma/2632-6107.png) · [Runtime](parity/../screenshots/employee-details.png) |
| [2635:6135](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2635-6135) | S15B · Employee work history · Ananya Rao | PASS | PASS | [Figma](parity/../figma/2635-6135.png) · [Runtime](parity/../screenshots/employee-history.png) |
| [2639:6162](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2639-6162) | S16 · New employee · Arjun Shah | PASS | PASS | [Figma](parity/../figma/2639-6162.png) · [Runtime](parity/../screenshots/figma-2639-6162.png) |
| [2639:6175](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2639-6175) | S16B · Edit employee · Ananya Rao | PASS | PASS | [Figma](parity/../figma/2639-6175.png) · [Runtime](parity/../screenshots/figma-2639-6175.png) |
| [2639:6189](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2639-6189) | S16C · New employee · saved details | PASS | PASS | [Figma](parity/../figma/2639-6189.png) · [Runtime](parity/../screenshots/figma-2639-6189.png) |
| [2639:6201](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2639-6201) | S16D · Edited employee · updated contact | PASS | PASS | [Figma](parity/../figma/2639-6201.png) · [Runtime](parity/../screenshots/figma-2639-6201.png) |
| [2639:6341](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2639-6341) | S16E · Edit employee · Arjun Shah | PASS | PASS | [Figma](parity/../figma/2639-6341.png) · [Runtime](parity/../screenshots/figma-2639-6341.png) |
| [2639:6399](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2639-6399) | S16F · Employees · Arjun added to directory | PASS | PASS | [Figma](parity/../figma/2639-6399.png) · [Runtime](parity/../screenshots/figma-2639-6399.png) |
| [2642:6365](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2642-6365) | S17 · Job workers · searchable directory | PASS | PASS | [Figma](parity/../figma/2642-6365.png) · [Runtime](parity/../screenshots/workers.png) |
| [2645:6400](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2645-6400) | S18 · Job worker details · Ramesh | PASS | PASS | [Figma](parity/../figma/2645-6400.png) · [Runtime](parity/../screenshots/worker-details.png) |
| [2645:6413](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2645-6413) | S18B · Ramesh · Work history | PASS | PASS | [Figma](parity/../figma/2645-6413.png) · [Runtime](parity/../screenshots/worker-history.png) |
| [2645:6423](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2645-6423) | S18C · Ramesh · Charges & payments | PASS | PASS | [Figma](parity/../figma/2645-6423.png) · [Runtime](parity/../screenshots/worker-account.png) |
| [2649:6482](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6482) | S19 · New job worker · Saira | PASS | PASS | [Figma](parity/../figma/2649-6482.png) · [Runtime](parity/../screenshots/figma-2649-6482.png) |
| [2649:6494](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6494) | S19B · Select work types · New worker | PASS | PASS | [Figma](parity/../figma/2649-6494.png) · [Runtime](parity/../screenshots/figma-2649-6494.png) |
| [2649:6506](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6506) | S19C · Existing worker match | PASS | PASS | [Figma](parity/../figma/2649-6506.png) · [Runtime](parity/../screenshots/figma-2649-6506.png) |
| [2649:6518](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6518) | S19D · Worker created · Saira details | PASS | PASS | [Figma](parity/../figma/2649-6518.png) · [Runtime](parity/../screenshots/figma-2649-6518.png) |
| [2649:6529](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6529) | S19E · Edit job worker · Ramesh | PASS | PASS | [Figma](parity/../figma/2649-6529.png) · [Runtime](parity/../screenshots/figma-2649-6529.png) |
| [2649:6542](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6542) | S19F · Updated worker · Ramesh details | PASS | PASS | [Figma](parity/../figma/2649-6542.png) · [Runtime](parity/../screenshots/figma-2649-6542.png) |
| [2649:6555](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6555) | S19G · Job workers · Saira added | PASS | PASS | [Figma](parity/../figma/2649-6555.png) · [Runtime](parity/../screenshots/figma-2649-6555.png) |
| [2649:6568](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6568) | S19H · Select work types · Edit Ramesh | PASS | PASS | [Figma](parity/../figma/2649-6568.png) · [Runtime](parity/../screenshots/figma-2649-6568.png) |
| [2649:6581](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2649-6581) | S19I · Duplicate worker · entry form | PASS | PASS | [Figma](parity/../figma/2649-6581.png) · [Runtime](parity/../screenshots/figma-2649-6581.png) |
| [2650:6760](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2650-6760) | S19J · Edit job worker · Saira | PASS | PASS | [Figma](parity/../figma/2650-6760.png) · [Runtime](parity/../screenshots/figma-2650-6760.png) |
| [2655:6811](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2655-6811) | S20 · Suppliers · searchable directory | PASS | PASS | [Figma](parity/../figma/2655-6811.png) · [Runtime](parity/../screenshots/suppliers.png) |
| [2658:6846](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2658-6846) | S21 · Supplier details · Example Textiles | PASS | PASS | [Figma](parity/../figma/2658-6846.png) · [Runtime](parity/../screenshots/supplier-details.png) |
| [2658:6859](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2658-6859) | S21B · Example Textiles · Purchases | PASS | PASS | [Figma](parity/../figma/2658-6859.png) · [Runtime](parity/../screenshots/figma-2658-6859.png) |
| [2658:6867](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2658-6867) | S21C · Example Textiles · Supplier account | PASS | PASS | [Figma](parity/../figma/2658-6867.png) · [Runtime](parity/../screenshots/supplier-account.png) |
| [2658:6879](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2658-6879) | S21D · Example Textiles · Tax details | PASS | PASS | [Figma](parity/../figma/2658-6879.png) · [Runtime](parity/../screenshots/supplier-registered-unverified.png) |
| [2658:6889](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2658-6889) | S21E · Supplier details · Demo Weaves | PASS | PASS | [Figma](parity/../figma/2658-6889.png) · [Runtime](parity/../screenshots/figma-2658-6889.png) |
| [2658:6899](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2658-6899) | S21F · Supplier details · Sona | PASS | PASS | [Figma](parity/../figma/2658-6899.png) · [Runtime](parity/../screenshots/figma-2658-6899.png) |
| [2663:6976](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-6976) | S22 · New supplier · base form | PASS | PASS | [Figma](parity/../figma/2663-6976.png) · [Runtime](parity/../screenshots/figma-2663-6976.png) |
| [2663:6988](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-6988) | S22B · Select GST registration · bottom sheet | PASS | PASS | [Figma](parity/../figma/2663-6988.png) · [Runtime](parity/../screenshots/figma-2663-6988.png) |
| [2663:7000](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7000) | S22C · Registered supplier · GSTIN details | PASS | PASS | [Figma](parity/../figma/2663-7000.png) · [Runtime](parity/../screenshots/figma-2663-7000.png) |
| [2663:7012](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7012) | S22D · Supplier created · Riya Fabrics | PASS | PASS | [Figma](parity/../figma/2663-7012.png) · [Runtime](parity/../screenshots/figma-2663-7012.png) |
| [2663:7023](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7023) | S22E · Suppliers · Riya added | PASS | PASS | [Figma](parity/../figma/2663-7023.png) · [Runtime](parity/../screenshots/figma-2663-7023.png) |
| [2663:7036](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7036) | S22F · Edit supplier · Example Textiles | PASS | PASS | [Figma](parity/../figma/2663-7036.png) · [Runtime](parity/../screenshots/figma-2663-7036.png) |
| [2663:7048](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7048) | S22G · Supplier details · updated Example Textiles | PASS | PASS | [Figma](parity/../figma/2663-7048.png) · [Runtime](parity/../screenshots/figma-2663-7048.png) |
| [2663:7062](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7062) | S22H · New supplier · duplicate entry | PASS | PASS | [Figma](parity/../figma/2663-7062.png) · [Runtime](parity/../screenshots/figma-2663-7062.png) |
| [2663:7074](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7074) | S22I · Existing supplier match | PASS | PASS | [Figma](parity/../figma/2663-7074.png) · [Runtime](parity/../screenshots/figma-2663-7074.png) |
| [2663:7086](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7086) | S22J · New supplier · required name | PASS | PASS | [Figma](parity/../figma/2663-7086.png) · [Runtime](parity/../screenshots/figma-2663-7086.png) |
| [2663:7098](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7098) | S22K · Registered supplier saved · Riya Fabrics | PASS | PASS | [Figma](parity/../figma/2663-7098.png) · [Runtime](parity/../screenshots/figma-2663-7098.png) |
| [2663:7109](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2663-7109) | S22L · Edit supplier · Riya Fabrics | PASS | PASS | [Figma](parity/../figma/2663-7109.png) · [Runtime](parity/../screenshots/figma-2663-7109.png) |
| [2664:7306](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2664-7306) | S22M · New supplier · Unregistered selected | PASS | PASS | [Figma](parity/../figma/2664-7306.png) · [Runtime](parity/../screenshots/figma-2664-7306.png) |
| [2664:7318](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2664-7318) | S22N · Unregistered supplier saved · Riya | PASS | PASS | [Figma](parity/../figma/2664-7318.png) · [Runtime](parity/../screenshots/figma-2664-7318.png) |
| [2667:7480](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2667-7480) | S22O · Edit Riya · Registered supplier | PASS | PASS | [Figma](parity/../figma/2667-7480.png) · [Runtime](parity/../screenshots/figma-2667-7480.png) |
| [2667:7493](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2667-7493) | S22P · Edit Riya · Unregistered supplier | PASS | PASS | [Figma](parity/../figma/2667-7493.png) · [Runtime](parity/../screenshots/figma-2667-7493.png) |
| [2673:7473](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2673-7473) | S23 · Godowns · items by selected location | PASS | PASS | [Figma](parity/../figma/2673-7473.png) · [Runtime](parity/../screenshots/godowns.png) |
| [2677:7552](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2677-7552) | S23B · Godowns · North Store selected (same view) | PASS | PASS | [Figma](parity/../figma/2677-7552.png) · [Runtime](parity/../screenshots/figma-2677-7552.png) |
| [2677:7570](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2677-7570) | S23C · Godowns · inline location selector expanded | PASS | PASS | [Figma](parity/../figma/2677-7570.png) · [Runtime](parity/../screenshots/figma-2677-7570.png) |
| [2677:7659](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2677-7659) | S23D · Godowns · North Store location selector expanded | PASS | PASS | [Figma](parity/../figma/2677-7659.png) · [Runtime](parity/../screenshots/figma-2677-7659.png) |
| [2682:7601](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2682-7601) | S24 · Stock movements · all locations | PASS | PASS | [Figma](parity/../figma/2682-7601.png) · [Runtime](parity/../screenshots/movements.png) |
| [2682:7715](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2682-7715) | S24B · Stock movements · Main Godown filtered | PASS | PASS | [Figma](parity/../figma/2682-7715.png) · [Runtime](parity/../screenshots/figma-2682-7715.png) |
| [2682:7727](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2682-7727) | S24C · Stock movements · North Store filtered (empty) | PASS | PASS | [Figma](parity/../figma/2682-7727.png) · [Runtime](parity/../screenshots/figma-2682-7727.png) |
| [2682:7739](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2682-7739) | S24D · Stock movements · All locations selector expanded | PASS | PASS | [Figma](parity/../figma/2682-7739.png) · [Runtime](parity/../screenshots/figma-2682-7739.png) |
| [2682:7751](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2682-7751) | S24E · Stock movements · Main Godown selector expanded | PASS | PASS | [Figma](parity/../figma/2682-7751.png) · [Runtime](parity/../screenshots/figma-2682-7751.png) |
| [2682:7763](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2682-7763) | S24F · Stock movements · North Store selector expanded | PASS | PASS | [Figma](parity/../figma/2682-7763.png) · [Runtime](parity/../screenshots/figma-2682-7763.png) |
| [2691:29082](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2691-29082) | S25 · Connections directory · future 4+ integrations | PASS | PASS | [Figma](parity/../figma/2691-29082.png) · [Runtime](parity/../screenshots/connections-four.png) |
| [2691:29094](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2691-29094) | S25B · TallyPrime · Paired company | PASS | PASS | [Figma](parity/../figma/2691-29094.png) · [Runtime](parity/../screenshots/connection-detail.png) |
| [2694:7938](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2694-7938) | S01B · More home · Connections expanded (1–3) | PASS | PASS | [Figma](parity/../figma/2694-7938.png) · [Runtime](parity/../screenshots/more-expanded.png) |
| [2698:7966](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2698-7966) | S26 · Settings · overview | PASS | PASS | [Figma](parity/../figma/2698-7966.png) · [Runtime](parity/../screenshots/settings.png) |
| [2701:7989](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2701-7989) | S27 · Business details · Example Studio | PASS | PASS | [Figma](parity/../figma/2701-7989.png) · [Runtime](parity/../screenshots/business-details.png) |
| [2701:8002](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2701-8002) | S27C · Business details · Edit in place | PASS | PASS | [Figma](parity/../figma/2701-8002.png) · [Runtime](parity/../screenshots/figma-2701-8002.png) |
| [2701:8015](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2701-8015) | S27D · Business details · Edit + choose godown | PASS | PASS | [Figma](parity/../figma/2701-8015.png) · [Runtime](parity/../screenshots/figma-2701-8015.png) |
| [2701:8028](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2701-8028) | S27E · Business details · Edited godown (draft) | PASS | PASS | [Figma](parity/../figma/2701-8028.png) · [Runtime](parity/../screenshots/figma-2701-8028.png) |
| [2701:8041](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2701-8041) | S27M · Business details · saved North Store collapsed | PASS | PASS | [Figma](parity/../figma/2701-8041.png) · [Runtime](parity/../screenshots/figma-2701-8041.png) |
| [2702:8108](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2702-8108) | S27F · Business details · North Store options | PASS | PASS | [Figma](parity/../figma/2702-8108.png) · [Runtime](parity/../screenshots/figma-2702-8108.png) |
| [2706:8156](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8156) | S27B · Business details · Legal & tax expanded | PASS | PASS | [Figma](parity/../figma/2706-8156.png) · [Runtime](parity/../screenshots/figma-2706-8156.png) |
| [2706:8237](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8237) | S27G · Business details · inline Edit + legal expanded | PASS | PASS | [Figma](parity/../figma/2706-8237.png) · [Runtime](parity/../screenshots/figma-2706-8237.png) |
| [2706:8250](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8250) | S27H · Business details · inline Edit + GST choice | PASS | PASS | [Figma](parity/../figma/2706-8250.png) · [Runtime](parity/../screenshots/figma-2706-8250.png) |
| [2706:8263](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8263) | S27I · Business details · inline Edit + registered GST | PASS | PASS | [Figma](parity/../figma/2706-8263.png) · [Runtime](parity/../screenshots/figma-2706-8263.png) |
| [2706:8276](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8276) | S27J · Business details · inline Edit + unregistered GST | PASS | PASS | [Figma](parity/../figma/2706-8276.png) · [Runtime](parity/../screenshots/figma-2706-8276.png) |
| [2706:8289](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8289) | S27K · Business details · saved registered GST | PASS | PASS | [Figma](parity/../figma/2706-8289.png) · [Runtime](parity/../screenshots/figma-2706-8289.png) |
| [2706:8305](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8305) | S27L · Business details · North Store + legal expanded | PASS | PASS | [Figma](parity/../figma/2706-8305.png) · [Runtime](parity/../screenshots/figma-2706-8305.png) |
| [2706:8611](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8611) | S27N · Business details · saved Unregistered | PASS | PASS | [Figma](parity/../figma/2706-8611.png) · [Runtime](parity/../screenshots/figma-2706-8611.png) |
| [2706:8666](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8666) | S27O · Business details · North Store + legal inline Edit | PASS | PASS | [Figma](parity/../figma/2706-8666.png) · [Runtime](parity/../screenshots/figma-2706-8666.png) |
| [2706:8730](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8730) | S27P · Business details · Registered collapsed | PASS | PASS | [Figma](parity/../figma/2706-8730.png) · [Runtime](parity/../screenshots/figma-2706-8730.png) |
| [2706:8747](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8747) | S27Q · Business details · Unregistered collapsed | PASS | PASS | [Figma](parity/../figma/2706-8747.png) · [Runtime](parity/../screenshots/figma-2706-8747.png) |
| [2706:8762](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8762) | S27R · Business details · Registered GST choices | PASS | PASS | [Figma](parity/../figma/2706-8762.png) · [Runtime](parity/../screenshots/figma-2706-8762.png) |
| [2706:8783](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8783) | S27S · Business details · Unregistered GST choices | PASS | PASS | [Figma](parity/../figma/2706-8783.png) · [Runtime](parity/../screenshots/figma-2706-8783.png) |
| [2706:8986](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8986) | S27T · Business details · edit Registered collapsed | PASS | PASS | [Figma](parity/../figma/2706-8986.png) · [Runtime](parity/../screenshots/figma-2706-8986.png) |
| [2706:8999](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2706-8999) | S27U · Business details · edit Unregistered collapsed | PASS | PASS | [Figma](parity/../figma/2706-8999.png) · [Runtime](parity/../screenshots/figma-2706-8999.png) |
| [2713:8717](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8717) | S28 · Codes & names · overview | PASS | PASS | [Figma](parity/../figma/2713-8717.png) · [Runtime](parity/../screenshots/codes-overview.png) |
| [2713:8727](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8727) | S28B · Codes & names · Finished goods expanded | PASS | PASS | [Figma](parity/../figma/2713-8727.png) · [Runtime](parity/../screenshots/figma-2713-8727.png) |
| [2713:8737](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8737) | S28C · Codes & names · Purchased materials expanded | PASS | PASS | [Figma](parity/../figma/2713-8737.png) · [Runtime](parity/../screenshots/figma-2713-8737.png) |
| [2713:8747](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8747) | S28D · Codes & names · Finished goods editing inline | PASS | PASS | [Figma](parity/../figma/2713-8747.png) · [Runtime](parity/../screenshots/figma-2713-8747.png) |
| [2713:8757](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8757) | S28E · Codes & names · Choose separator inline | PASS | PASS | [Figma](parity/../figma/2713-8757.png) · [Runtime](parity/../screenshots/figma-2713-8757.png) |
| [2713:8767](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8767) | S28F · Codes & names · Review version 2 inline | PASS | PASS | [Figma](parity/../figma/2713-8767.png) · [Runtime](parity/../screenshots/figma-2713-8767.png) |
| [2713:8777](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8777) | S28G · Codes & names · Version 2 saved | PASS | PASS | [Figma](parity/../figma/2713-8777.png) · [Runtime](parity/../screenshots/figma-2713-8777.png) |
| [2713:8787](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8787) | S28H · Codes & names · Find by code expanded | PASS | PASS | [Figma](parity/../figma/2713-8787.png) · [Runtime](parity/../screenshots/figma-2713-8787.png) |
| [2713:8797](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8797) | S28I · Codes & names · Alias matches CK18 | PASS | PASS | [Figma](parity/../figma/2713-8797.png) · [Runtime](parity/../screenshots/code-ambiguous.png) |
| [2713:8807](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2713-8807) | S28J · Codes & names · Purchased materials editing inline | PASS | PASS | [Figma](parity/../figma/2713-8807.png) · [Runtime](parity/../screenshots/figma-2713-8807.png) |
| [2714:9016](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2714-9016) | S28K · Codes & names · Finished goods slash draft | PASS | PASS | [Figma](parity/../figma/2714-9016.png) · [Runtime](parity/../screenshots/figma-2714-9016.png) |
| [2715:30338](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2715-30338) | S28L · Codes & names · Version 2 collapsed | PASS | PASS | [Figma](parity/../figma/2715-30338.png) · [Runtime](parity/../screenshots/figma-2715-30338.png) |
| [2715:30348](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2715-30348) | S28M · Codes & names · Editing active version 2 | PASS | PASS | [Figma](parity/../figma/2715-30348.png) · [Runtime](parity/../screenshots/figma-2715-30348.png) |
| [2715:30368](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2715-30368) | S28N · Codes & names · Slash selected separator options | PASS | PASS | [Figma](parity/../figma/2715-30368.png) · [Runtime](parity/../screenshots/figma-2715-30368.png) |

## Side-by-side review sheets

Each pair shows Figma on the left and the rendered app on the right. Data differences and necessary retained controls are documented individually.

### Sheet 01

Nodes: `2567:5372`, `2572:8959`, `2574:5427`, `2578:5450`, `2578:5458`, `2580:5505`.

![Figma and runtime comparison sheet 01](parity/contact-sheets/01.png)

### Sheet 02

Nodes: `2582:5514`, `2585:5522`, `2588:5538`, `2592:5546`, `2594:5571`, `2598:5617`.

![Figma and runtime comparison sheet 02](parity/contact-sheets/02.png)

### Sheet 03

Nodes: `2598:5711`, `2598:5782`, `2598:5841`, `2598:5889`, `2603:5729`, `2605:5759`.

![Figma and runtime comparison sheet 03](parity/contact-sheets/03.png)

### Sheet 04

Nodes: `2611:5789`, `2613:5819`, `2616:5869`, `2619:5876`, `2619:5919`, `2623:5910`.

![Figma and runtime comparison sheet 04](parity/contact-sheets/04.png)

### Sheet 05

Nodes: `2623:5922`, `2623:5934`, `2624:5988`, `2625:6022`, `2625:6089`, `2629:6107`.

![Figma and runtime comparison sheet 05](parity/contact-sheets/05.png)

### Sheet 06

Nodes: `2632:6107`, `2635:6135`, `2639:6162`, `2639:6175`, `2639:6189`, `2639:6201`.

![Figma and runtime comparison sheet 06](parity/contact-sheets/06.png)

### Sheet 07

Nodes: `2639:6341`, `2639:6399`, `2642:6365`, `2645:6400`, `2645:6413`, `2645:6423`.

![Figma and runtime comparison sheet 07](parity/contact-sheets/07.png)

### Sheet 08

Nodes: `2649:6482`, `2649:6494`, `2649:6506`, `2649:6518`, `2649:6529`, `2649:6542`.

![Figma and runtime comparison sheet 08](parity/contact-sheets/08.png)

### Sheet 09

Nodes: `2649:6555`, `2649:6568`, `2649:6581`, `2650:6760`, `2655:6811`, `2658:6846`.

![Figma and runtime comparison sheet 09](parity/contact-sheets/09.png)

### Sheet 10

Nodes: `2658:6859`, `2658:6867`, `2658:6879`, `2658:6889`, `2658:6899`, `2663:6976`.

![Figma and runtime comparison sheet 10](parity/contact-sheets/10.png)

### Sheet 11

Nodes: `2663:6988`, `2663:7000`, `2663:7012`, `2663:7023`, `2663:7036`, `2663:7048`.

![Figma and runtime comparison sheet 11](parity/contact-sheets/11.png)

### Sheet 12

Nodes: `2663:7062`, `2663:7074`, `2663:7086`, `2663:7098`, `2663:7109`, `2664:7306`.

![Figma and runtime comparison sheet 12](parity/contact-sheets/12.png)

### Sheet 13

Nodes: `2664:7318`, `2667:7480`, `2667:7493`, `2673:7473`, `2677:7552`, `2677:7570`.

![Figma and runtime comparison sheet 13](parity/contact-sheets/13.png)

### Sheet 14

Nodes: `2677:7659`, `2682:7601`, `2682:7715`, `2682:7727`, `2682:7739`, `2682:7751`.

![Figma and runtime comparison sheet 14](parity/contact-sheets/14.png)

### Sheet 15

Nodes: `2682:7763`, `2691:29082`, `2691:29094`, `2694:7938`, `2698:7966`, `2701:7989`.

![Figma and runtime comparison sheet 15](parity/contact-sheets/15.png)

### Sheet 16

Nodes: `2701:8002`, `2701:8015`, `2701:8028`, `2701:8041`, `2702:8108`, `2706:8156`.

![Figma and runtime comparison sheet 16](parity/contact-sheets/16.png)

### Sheet 17

Nodes: `2706:8237`, `2706:8250`, `2706:8263`, `2706:8276`, `2706:8289`, `2706:8305`.

![Figma and runtime comparison sheet 17](parity/contact-sheets/17.png)

### Sheet 18

Nodes: `2706:8611`, `2706:8666`, `2706:8730`, `2706:8747`, `2706:8762`, `2706:8783`.

![Figma and runtime comparison sheet 18](parity/contact-sheets/18.png)

### Sheet 19

Nodes: `2706:8986`, `2706:8999`, `2713:8717`, `2713:8727`, `2713:8737`, `2713:8747`.

![Figma and runtime comparison sheet 19](parity/contact-sheets/19.png)

### Sheet 20

Nodes: `2713:8757`, `2713:8767`, `2713:8777`, `2713:8787`, `2713:8797`, `2713:8807`.

![Figma and runtime comparison sheet 20](parity/contact-sheets/20.png)

### Sheet 21

Nodes: `2714:9016`, `2715:30338`, `2715:30348`, `2715:30368`.

![Figma and runtime comparison sheet 21](parity/contact-sheets/21.png)
