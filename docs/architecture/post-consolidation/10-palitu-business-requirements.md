# 10 — Palitu business requirements (founder-facing questionnaire)

Known: Palitu sells caps online; stack named by the founder = Shopify, Tally Prime, Shiprocket, Delhivery, Razorpay, Meta Ads. Everything else below is **unknown** and must not be assumed. Zoho Books is not assumed.

Legend: **[A]** must be answered before architecture approval · **[P]** can be resolved during the pilot.

## 1. Business shape
- **[A] Q-BIZ-1** Is Palitu online-only, or also selling through a store, stalls, marketplaces (Amazon, Myntra, Flipkart, Meesho), wholesale or B2B?
- **[A] Q-BIZ-2** Roughly how many orders per month, and how many active products/variants?
- [P] Q-BIZ-3 How many people work on operations, and who does what (packing, Shopify admin, accounts, ads)?

## 2. Sourcing and manufacturing
- **[A] Q-SRC-1** Do you buy finished caps, manufacture them, or customize blanks (embroidery/print)? Which share of each?
- [A] Q-SRC-2 If you manufacture or customize: in-house or job work? Do you track materials and work orders anywhere?
- [P] Q-SRC-3 How many suppliers? Do you place purchase orders, or just receive invoices?

## 3. Products, variants, SKUs and barcodes
- **[A] Q-PRD-1** How are products structured in Shopify (one product per design with colour/size variants, or one product per colour)?
- **[A] Q-PRD-2** Does every Shopify variant have a SKU? Are SKUs unique and the same as in Tally and Shiprocket?
- [A] Q-PRD-3 Do you use barcodes? Printed by you, by the supplier, or none?
- [P] Q-PRD-4 Do you have custom/personalized orders?
- [P] Q-PRD-5 Which product attributes matter for decisions (colour, style, material, collection, price band)?

## 4. Stock
- **[A] Q-INV-1** Where is stock physically kept (home, warehouse, 3PL, Shiprocket fulfilment)? How many locations?
- **[A] Q-INV-2** Which system do you trust for stock today — Shopify, Tally, a spreadsheet, or none? Does anyone count physically, how often?
- [A] Q-INV-3 Are caps of the same SKU interchangeable, or do you ever need to identify an individual cap?
- [P] Q-INV-4 Do you track batches/lots (production runs, supplier lots, quality issues by lot)?
- [P] Q-INV-5 How are damaged/returned caps handled — restocked, written off, sold as seconds?

## 5. Shopify and order processing
- [A] Q-SHOP-1 Which Shopify plan, apps and payment gateways (Razorpay app? Shopify Payments? COD app)?
- [A] Q-SHOP-2 Is Shiprocket connected to Shopify as a channel (orders flow automatically)? Do you ever ship outside Shiprocket?
- [P] Q-SHOP-3 Do you edit orders after placement (split, exchange, address change)?
- [P] Q-SHOP-4 Are discount codes/influencer codes used heavily?

## 6. Shipping, COD and returns
- **[A] Q-SHIP-1** Which couriers through Shiprocket, and do you also hold a direct Delhivery account? Why both?
- [A] Q-SHIP-2 Share of COD vs prepaid orders. Do you verify COD orders before shipping?
- [A] Q-SHIP-3 How do you learn about RTO (return to origin) and NDR (failed delivery), and who acts on it?
- [P] Q-SHIP-4 How are customer returns and exchanges handled (reverse pickup, store credit, refunds)?
- [P] Q-SHIP-5 How and when are COD remittances received, and do you reconcile them?

## 7. Payments and refunds
- [A] Q-PAY-1 Is Razorpay used only through Shopify checkout, or also payment links/UPI/QR outside Shopify?
- [P] Q-PAY-2 Do you reconcile Razorpay settlements against orders? How often do discrepancies occur?
- [P] Q-PAY-3 How are refunds issued (Razorpay, Shopify, bank transfer)?

## 8. Accounting
- **[A] Q-ACC-1** Who maintains Tally (you, staff, external accountant)? Is Tally on one PC that is usually on?
- **[A] Q-ACC-2** Are sales booked per order, per day, per settlement, or monthly? Are purchases and stock items maintained in Tally?
- [A] Q-ACC-3 Would you allow a small Threadflo Bridge program on the Tally PC for read-only access?
- [P] Q-ACC-4 What does your accountant need from you each month that is painful to produce?

## 9. Advertising
- [A] Q-ADS-1 Which ad accounts and business portfolios do you use? Who owns them (you or an agency)?
- [P] Q-ADS-2 Do you use UTMs consistently on ads? Any other channels (Google, influencers)?
- [P] Q-ADS-3 What decision do you make from ad data today (scale/pause campaigns, which products to push)?

## 10. Reconciliation, reports and current tools
- [A] Q-REP-1 Which reports or spreadsheets do you produce today, and how long do they take?
- [P] Q-REP-2 What do you reconcile manually (payments, COD, shipping charges, stock)?

## 11. Problems and decisions
- **[A] Q-DEC-1** What are the three decisions you most want better data for (reorder, which designs to drop, ad budget, courier choice, pricing)?
- **[A] Q-DEC-2** What problems cost you the most money today (RTO, stockouts, dead stock, ad waste, settlement leakage)?
- [P] Q-DEC-3 What would make you stop using a new tool within a week?

## 12. Adoption, consent and value
- **[A] Q-ADO-1** Are you willing to grant read-only access to Shopify, Razorpay, Shiprocket, Delhivery, Meta and Tally for a pilot? Any you would exclude?
- **[A] Q-ADO-2** How much history are you comfortable sharing (3/6/12 months, all)? Any data you do not want us to store (customer phone/address)?
- [A] Q-ADO-3 Are you willing to change workflows (e.g. recording stock counts or purchases in Threadflo), or should Threadflo only observe for now?
- [P] Q-ADO-4 If the pilot shows clear value, what would you expect to pay monthly, and what would it have to show?
- [A] Q-ADO-5 May anonymized/aggregate learnings be used across Threadflo customers? (Default assumption: **no**.)

## Unvalidated assumptions in this audit (to confirm or discard)

| ID | Assumption | Used in |
|---|---|---|
| U-1 | Palitu is online-only via Shopify | [11](11-intelligence-opportunities.md) feature choice |
| U-2 | Shiprocket is a Shopify channel and its `channel_order_id` identifies the Shopify order | [04 §4.1](04-canonical-data-and-source-authority.md) |
| U-3 | Razorpay is a Shopify checkout gateway with a usable cross-reference | [04 §4.1] |
| U-4 | Caps of one SKU are interchangeable (quantity tracking) | [05] |
| U-5 | Tally holds purchases/costs usable for COGS | [11] margin |
| U-6 | Order volume is small enough for polling | [09] |
| U-7 | Meta ad accounts are owned by Palitu's business portfolio | [07] S-18 |
