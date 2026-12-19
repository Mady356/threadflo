# 11 — Intelligence opportunities

## 1. What is technically possible today
- **Operational intelligence (Palki-style data):** eight deterministic reports and six insight rules over operational tables (`lib/intelligence/reports.ts:9-52`, `insights.ts`), with documented conditions, versioned rules and domain authorization. None of it reads external data.
- **External data:** only in the research store; cross-provider evidence exists as research comparisons (`lib/research/compare.ts`) and Tally/Zoho experiments E01–E10 (`experiments/tally-zoho.ts`), which already label results `evidence_supported | discrepancy_found | insufficient_evidence` and pin source versions. **This labelling discipline is the right template for merchant intelligence.**
- **Meta:** a live 7-day spend/impressions/clicks read for one ad account (`meta.ts:162-170`), not persisted, release-gated.

## 2. Result labels (apply everywhere)
- **Observed fact** — a value read from one source record (Razorpay fee on payment X).
- **Derived metric** — deterministic calculation over facts with verified links only (RTO rate by courier).
- **Estimate** — uses allocation, candidate links or assumptions; always shows the method and assumption (contribution margin with allocated freight).
- **Recommendation** — a suggested action with its evidence; never executed automatically.

## 3. Use-case evaluation for Palitu

| Use case | Source data | Available in adapters? | Missing | Identity needed | Method | Authority | Limits | Reliability | Value | Depends on |
|---|---|---|---|---|---|---|---|---|---|---|
| **Payment reconciliation & settlement discrepancies** | Shopify orders+transactions; Razorpay payments, refunds, settlements, settlement_reconciliation | Yes | Live validation of cross-reference keys (U-3) | order↔payment, payment↔settlement | Match; flag orders paid without settlement, settlements without orders, fee anomalies, refunds not reflected | Razorpay authoritative for money moved; Shopify for order value | Razorpay amounts in paise; partial captures; Shopify edits | **High** once keys verified | High (cash leakage) | Shopify, Razorpay, Layer 2–5 |
| **COD remittance reconciliation** | Shiprocket shipments (COD amount, status), remittance data | Partly | Remittance/UTR history needs exports (`shiprocket.ts:179`) | shipment↔order | Delivered COD vs remitted | Shiprocket for remittance | API gaps | Medium | High for COD-heavy sellers | File import of remittance reports |
| **RTO rate & cost** | Shopify orders (payment mode, pincode), Shiprocket shipments (status, freight, RTO), Delhivery tracking | Yes | Freight invoice detail | order↔shipment, AWB↔tracking | RTO count/ order count by courier, pincode, payment mode, SKU; cost = forward+reverse freight + lost margin (estimate) | Shiprocket/Delhivery for status | Status mapping per courier | High (rate), Medium (cost) | **Very high** for Indian D2C | Shopify, Shiprocket |
| **Courier performance** | Shiprocket/Delhivery tracking events | Yes | — | AWB | Pickup→delivery days, NDR rate, RTO rate by courier/zone | Courier events | Event semantics differ | High | Medium-high | Same as above |
| **Return rates** | Shopify returns/refunds; Shiprocket returns | Yes | Reasons often free text | order↔return | Returns / delivered by SKU, design | Shopify for customer returns | Exchanges vs refunds | High | Medium | Shopify |
| **SKU / design profitability & contribution margin** | Shopify revenue, discounts; COGS (Shopify `unitCost` or Tally purchases); Razorpay fees; Shiprocket freight; returns | Mostly | Reliable COGS (U-5), packaging, fixed costs | variant↔Tally item, order↔payment, order↔shipment | Revenue − discounts − COGS − payment fees − freight − return losses; **ads shown separately, not allocated per order** | Cost authority is a business decision (D-11) | Accounting revenue ≠ cash; allocations are estimates | Medium | **High** | Most layers |
| **Inventory health / slow-moving stock** | Shopify inventory levels (named quantities), sales velocity | Yes | Physical count reliability (Q-INV-2) | variant | Days of cover = available / avg daily units (28/90 d); reuse `unsold`/`slow` rule logic | Shopify `available` as reported stock (not physical) | Stock accuracy unknown | Medium | High | Shopify only |
| **Replenishment recommendations** | Above + supplier lead times | Partly | Lead times, MOQ | variant | Reorder point = velocity × lead time + safety; recommendation only | — | Seasonality, launches | Low-medium early | High later | Q-SRC answers |
| **Advertising effectiveness** | Meta daily spend/clicks/reported conversions; Shopify orders with UTM / `customerJourneySummary` | Yes (`insights_*_daily` datasets) | Live validation; UTM discipline | campaign↔UTM (weak) | Blended MER = revenue / spend; platform-reported ROAS shown as reported; UTM-attributed orders as a lower bound | Meta authoritative only for its own spend | **No per-order allocation**; attribution windows differ; iOS/consent loss | Medium (blended), Low (per campaign) | High | Meta, Shopify |
| **Customer acquisition cost** | Spend; first-time orders (Shopify `customerOrderIndex`) | Yes | Multi-channel spend | customer dedup | Spend / new customers (blended) | — | Blended only | Medium | Medium | Same |
| **Repeat purchases** | Shopify customers/orders | Yes | Guest checkouts | customer identity (hashed phone/email) | Cohort repeat rate | Shopify | Guest duplicates | Medium | Medium | Shopify |
| **Product similarity / assortment** | Product images + attributes + sales | Images as URLs only | Image bytes, cap taxonomy, evaluation | product↔images | DINOv2 neighbours + sales by cluster | — | Unevaluated | Low until evaluated | Medium | Vision P2/P3 |
| **Demand forecasting** | ≥12 months sales | Possibly | History length | variant | Seasonal baselines first | — | Sparse SKUs | Low early | Medium | P3 |

Note: the Meta research adapter already declares daily insights datasets at account, campaign, ad set and ad level (`lib/research/adapters/meta-ads.ts:71-74`, delivery fields incl. `spend`, `clicks`, `impressions`), using synchronous reads only — asynchronous insights jobs are deliberately excluded because they require a POST (`meta-ads.ts:13-14`). Live reads remain unverified (first-trial findings), so ad metrics depend on G2 validation with a real portfolio-owned account.

## 4. Smallest pilot feature set (recommended)

1. **Order-to-cash reconciliation** (Shopify ↔ Razorpay ↔ settlements, plus COD from Shiprocket where data allows): list of discrepancies with evidence. Money the merchant can recover is the most persuasive proof.
2. **RTO & courier scorecard**: RTO rate and estimated cost by courier, pincode zone, payment mode and SKU, with NDR follow-up list.
3. **SKU health**: days of cover, slow movers, return rate per variant from Shopify alone.
4. **Contribution margin by design (estimate)** once COGS source is agreed — explicitly labelled estimate; ad spend shown at campaign/blended level beside it.

These need Shopify + Razorpay + Shiprocket first (Delhivery adds tracking depth; Meta and Tally add margin and ads context). None needs operational adoption, inventory generalization or vision. Delivery surface: a small set of Intelligence report kinds reusing the existing report/insight framework, each result tagged with its label and data freshness.
