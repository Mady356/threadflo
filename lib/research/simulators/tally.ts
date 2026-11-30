import { parseTallyReadTask, tallyTaskPayload, type TallyReadRef, type TallyReadTask } from "@/lib/bridge/erp/tally-research-task";
import { shopPlan } from "@/lib/bridge/erp/tally-shop";
/**
 * SYNTHETIC TallyPrime company and Bridge device for research tests. Nothing here is a real merchant.
 * The device answers the exact XML produced by the existing Bridge builder (lib/bridge/erp/tally-shop.ts → shopRequest)
 * in Tally's native XML shape, so the real parser and validators run unchanged.
 */
import { XMLBuilder } from "fast-xml-parser";
import type { ConnectorPlan } from "@/lib/bridge/erp/connector";
import type { BridgeConnectionFacts, BridgeReadChannel } from "../hosts/tally-bridge-client";

type Obj = Record<string, any>;
const num = (n: number) => ({ "#text": String(n), "@_TYPE": "Number" });
const amt = (n: number) => n.toFixed(2);
const qty = (n: number, u = "pcs") => `${n} ${u}`;

export class TallyCompanySim {
  constructor(readonly guid = "syn-tally-co-0001", readonly name = "Synthetic Saree House (SIMULATED)") { this.build(); }
  collections: Record<string, Obj[]> = {};
  bills: Record<string, Obj[]> = {}; // ledger GUID → bills
  batches: Record<string, Obj[]> = {}; // item GUID → batches
  private mid = 0;
  private alter = 100;
  private add(type: string, o: Obj) {
    const masterId = ++this.mid, alterId = ++this.alter;
    const rec = { "@_NAME": o.NAME ?? o.VOUCHERNUMBER, GUID: o.GUID, MASTERID: num(masterId), ALTERID: num(alterId), ...o };
    (this.collections[type] ??= []).push(rec);
    return rec;
  }
  /** Edit an object as a merchant would in TallyPrime: same GUID and MasterID, new AlterID. */
  alterObject(type: string, guid: string, patch: Obj) {
    const o = this.collections[type].find((x) => x.GUID === guid)!;
    Object.assign(o, patch, { ALTERID: num(++this.alter) });
  }
  /** Delete: the object simply disappears from Tally collections. */
  deleteObject(type: string, guid: string) { this.collections[type] = this.collections[type].filter((x) => x.GUID !== guid); }

  private build() {
    this.add("Company", { GUID: this.guid, NAME: this.name, MAILINGNAME: this.name, STATENAME: "Maharashtra", COUNTRYNAME: "India", GSTREGISTRATIONNUMBER: "27ABCDE1234F1Z5", BOOKSFROM: "20250401", STARTINGFROM: "20250401", EMAIL: "accounts@synthetic-saree.example.test", "ADDRESS.LIST": { ADDRESS: ["12 Synthetic Market Road", "Synthetic City"] } });
    for (const [g, parent] of [["Sundry Debtors", "Current Assets"], ["Sundry Creditors", "Current Liabilities"], ["Bank Accounts", "Current Assets"], ["Indirect Expenses", "Primary"], ["Direct Expenses", "Primary"], ["Sales Accounts", "Primary"], ["Purchase Accounts", "Primary"], ["Duties & Taxes", "Current Liabilities"]])
      this.add("Group", { GUID: `syn-grp-${g.replace(/\W+/g, "-").toLowerCase()}`, NAME: g, PARENT: parent });
    const L = (key: string, name: string, parent: string, extra: Obj = {}) => this.add("Ledger", { GUID: `syn-led-${key}`, NAME: name, PARENT: parent, OPENINGBALANCE: "0.00", ...extra });
    for (let i = 1; i <= 6; i++) L(`cust-${i}`, `Synthetic Customer ${i}`, "Sundry Debtors", { PARTYGSTIN: i % 2 ? `27AAAPC${1000 + i}A1Z${i}` : "", LEDGERPHONE: `+91 90000 1000${i}`, "ADDRESS.LIST": { ADDRESS: [`${i} Synthetic Lane`] } });
    for (let i = 1; i <= 3; i++) L(`sup-${i}`, `Synthetic Weaver Supplier ${i}`, "Sundry Creditors", { PARTYGSTIN: `09AAAFS${2000 + i}B1Z${i}` });
    L("hdfc", "HDFC Bank (synthetic)", "Bank Accounts", { BANKACCOUNTNUMBER: "50100000000001", IFSCODE: "HDFC0000001", OPENINGBALANCE: "-250000.00" });
    L("rzp-clearing", "Razorpay Clearing", "Bank Accounts");
    L("cash", "Cash", "Cash-in-Hand");
    L("capital", "Capital Account (synthetic)", "Capital Account", { OPENINGBALANCE: "250000.00" });
    for (const [k, n, p] of [["rent", "Shop Rent", "Indirect Expenses"], ["packaging", "Packaging Material", "Indirect Expenses"], ["courier", "Courier Charges - Delhivery", "Indirect Expenses"], ["meta", "Advertising - Meta Ads", "Indirect Expenses"], ["rzp-fee", "Razorpay Gateway Charges", "Indirect Expenses"], ["jobwork", "Job Work Charges", "Direct Expenses"], ["salary", "Salaries (aggregated)", "Indirect Expenses"], ["freight", "Freight Inward", "Direct Expenses"], ["sales", "Sales GST 5%", "Sales Accounts"], ["purchase", "Purchase GST 5%", "Purchase Accounts"], ["igst-out", "Output IGST", "Duties & Taxes"], ["igst-in", "Input IGST", "Duties & Taxes"], ["discount", "Trade Discount", "Indirect Expenses"]] as const)
      L(k, n, p);
    for (const [k, n] of [["main", "Main Location"], ["floor", "Shop Floor"], ["karigar", "Karigar - Synthetic Weaver A"], ["damaged", "Damaged Goods"]]) this.add("Godown", { GUID: `syn-gdn-${k}`, NAME: n, PARENT: "Primary" });
    this.add("Unit", { GUID: "syn-unit-pcs", NAME: "pcs", ISSIMPLEUNIT: "Yes" });
    this.add("Unit", { GUID: "syn-unit-mtr", NAME: "mtr", ISSIMPLEUNIT: "Yes" });
    for (const g of ["Sarees", "Dupattas", "Fabric"]) this.add("StockGroup", { GUID: `syn-sg-${g.toLowerCase()}`, NAME: g, PARENT: "Primary" });
    this.add("StockCategory", { GUID: "syn-cat-silk", NAME: "Silk", PARENT: "Primary" });
    this.add("CostCentre", { GUID: "syn-cc-shop", NAME: "Retail Shop", PARENT: "Primary" });
    this.add("CostCentre", { GUID: "syn-cc-online", NAME: "Online Store", PARENT: "Primary" });
    for (const [v, p] of [["Sales", "Sales"], ["Purchase", "Purchase"], ["Receipt", "Receipt"], ["Payment", "Payment"], ["Journal", "Journal"], ["Credit Note", "Credit Note"], ["Stock Journal", "Stock Journal"], ["Material Out", "Material Out"], ["Material In", "Material In"], ["Online Sales", "Sales"]])
      this.add("VoucherType", { GUID: `syn-vt-${v.replace(/\W+/g, "-").toLowerCase()}`, NAME: v, PARENT: p, ISACTIVE: "Yes" });

    // Items: aliases in NAME.LIST, part number as article code where used; HSN/GST; opening stock by batch.
    const items = [
      ["br", "Banarasi Silk Saree Red", "SYN-BR-001", "AC-1001", "Sarees", 1500, 10, "pcs"],
      ["bg", "Banarasi Silk Saree Green", "SYN-BG-002", "AC-1002", "Sarees", 1550, 8, "pcs"],
      ["kc", "Kanjeevaram Saree Cream", "SYN-KC-003", "", "Sarees", 4200, 4, "pcs"],
      ["cd", "Cotton Dupatta Indigo", "SYN-CD-004", "AC-1004", "Dupattas", 300, 30, "pcs"],
      ["dup", "Cotton Dupatta Indigo (old code)", "SYN-CD-004", "AC-1005", "Dupattas", 290, 0, "pcs"], // duplicate alias for E02
      ["silk", "Raw Silk Fabric", "", "", "Fabric", 900, 40, "mtr"],
      ["pt", "Patola Saree (job work output)", "SYN-PT-007", "AC-1007", "Sarees", 0, 0, "pcs"],
    ] as const;
    for (const [k, name, alias, part, group, rate, open, unit] of items) {
      const it = this.add("StockItem", {
        GUID: `syn-item-${k}`, NAME: name, "NAME.LIST": { NAME: alias ? [name, alias] : [name] }, ...(part ? { PARTNO: part } : {}), PARENT: group, CATEGORY: group === "Fabric" ? "" : "Silk", BASEUNITS: unit,
        "HSNDETAILS.LIST": { HSNCODE: group === "Fabric" ? "5007" : "5208", APPLICABLEFROM: "20250401" }, "GSTDETAILS.LIST": { APPLICABLEFROM: "20250401", TAXABILITY: "Taxable", "STATEWISEDETAILS.LIST": { "RATEDETAILS.LIST": [{ GSTRATEDUTYHEAD: "IGST", GSTRATE: "5" }] } },
        "STANDARDPRICELIST.LIST": rate ? { DATE: "20250401", RATE: `${amt(rate * 1.6)}/${unit}` } : undefined,
        OPENINGBALANCE: qty(open, unit), OPENINGVALUE: amt(-open * rate), OPENINGRATE: `${amt(rate)}/${unit}`,
      });
      if (open) (this.batches[it.GUID] ??= []).push({ NAME: "Primary Batch", BATCHNAME: "Primary Batch", GODOWNNAME: "Main Location", STOCKITEMNAME: name, OPENINGBALANCE: qty(open, unit), OPENINGVALUE: amt(-open * rate) });
    }

    const toArr = (x: any) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
    // A party amount given as NaN is derived so the voucher balances, exactly as Tally requires.
    const V = (key: string, type: string, date: string, extra: Obj) => {
      const les = toArr(extra["ALLLEDGERENTRIES.LIST"]);
      const allocs = toArr(extra["ALLINVENTORYENTRIES.LIST"]).flatMap((e: Obj) => toArr(e["ACCOUNTINGALLOCATIONS.LIST"]));
      const auto = les.find((e: Obj) => e.AMOUNT === "NaN");
      if (auto) {
        const rest = [...les.filter((e: Obj) => e !== auto), ...allocs].reduce((t: number, e: Obj) => t + parseFloat(e.AMOUNT), 0);
        auto.AMOUNT = amt(-rest); auto.ISDEEMEDPOSITIVE = -rest < 0 ? "Yes" : "No";
        for (const b of toArr(auto["BILLALLOCATIONS.LIST"])) b.AMOUNT = amt(-rest);
      }
      return this.add("Voucher", { GUID: `syn-vch-${key}`, VOUCHERNUMBER: key.toUpperCase(), VOUCHERTYPENAME: type, DATE: date, ISCANCELLED: "No", ISOPTIONAL: "No", ...extra });
    };
    const inv = (item: string, q: number, rate: number, inward: boolean, godown = "Main Location", batch = "Primary Batch", unit = "pcs", ledger?: string) => ({
      STOCKITEMNAME: item, ISDEEMEDPOSITIVE: inward ? "Yes" : "No", ACTUALQTY: qty(q, unit), BILLEDQTY: qty(q, unit), RATE: `${amt(rate)}/${unit}`, AMOUNT: amt(inward ? -q * rate : q * rate),
      "BATCHALLOCATIONS.LIST": { GODOWNNAME: godown, BATCHNAME: batch, ACTUALQTY: qty(q, unit), BILLEDQTY: qty(q, unit), AMOUNT: amt(inward ? -q * rate : q * rate) },
      ...(ledger ? { "ACCOUNTINGALLOCATIONS.LIST": { LEDGERNAME: ledger, AMOUNT: amt(inward ? -q * rate : q * rate) } } : {}),
    });
    const led = (name: string, amount: number, extra: Obj = {}) => ({ LEDGERNAME: name, AMOUNT: Number.isNaN(amount) ? "NaN" : amt(amount), ISDEEMEDPOSITIVE: amount < 0 ? "Yes" : "No", ...extra });
    const bill = (ref: string, amount: number, type = "New Ref") => ({ "BILLALLOCATIONS.LIST": { NAME: ref, BILLTYPE: type, AMOUNT: Number.isNaN(amount) ? "NaN" : amt(amount) } });

    // Purchases: supplier invoice numbers become batch names (lot identity), plus freight and discount.
    V("pur-001", "Purchase", "20250410", { PARTYLEDGERNAME: "Synthetic Weaver Supplier 1", REFERENCE: "SW1/INV/0091", "ALLINVENTORYENTRIES.LIST": [inv("Banarasi Silk Saree Red", 6, 1500, true, "Main Location", "SW1/INV/0091", "pcs", "Purchase GST 5%"), inv("Banarasi Silk Saree Green", 4, 1550, true, "Main Location", "SW1/INV/0091", "pcs", "Purchase GST 5%")],
      "ALLLEDGERENTRIES.LIST": [led("Synthetic Weaver Supplier 1", NaN, bill("SW1/INV/0091", NaN)), led("Input IGST", -760), led("Freight Inward", -400), led("Trade Discount", 200)] });
    V("pur-002", "Purchase", "20250502", { PARTYLEDGERNAME: "Synthetic Weaver Supplier 2", REFERENCE: "SW2-77", "ALLINVENTORYENTRIES.LIST": [inv("Raw Silk Fabric", 30, 900, true, "Main Location", "SW2-77", "mtr", "Purchase GST 5%"), inv("Cotton Dupatta Indigo", 20, 300, true, "Main Location", "SW2-77", "pcs", "Purchase GST 5%")],
      "ALLLEDGERENTRIES.LIST": [led("Synthetic Weaver Supplier 2", NaN, bill("SW2-77", NaN)), led("Input IGST", -1650)] });
    // Sales with Shopify order references and Razorpay payment ids.
    const sale = (k: string, date: string, cust: number, item: string, q: number, rate: number, ref: string, narration: string, extra: Obj = {}) =>
      V(k, k.startsWith("os") ? "Online Sales" : "Sales", date, { PARTYLEDGERNAME: `Synthetic Customer ${cust}`, REFERENCE: ref, NARRATION: narration, "ALLINVENTORYENTRIES.LIST": [inv(item, q, rate, false, "Main Location", "Primary Batch", "pcs", "Sales GST 5%")],
        "ALLLEDGERENTRIES.LIST": [led(`Synthetic Customer ${cust}`, NaN, bill(`${k.toUpperCase()}`, NaN)), led("Output IGST", q * rate * 0.05)], "CATEGORYALLOCATIONS.LIST": { CATEGORY: "Primary Cost Category", "COSTCENTREALLOCATIONS.LIST": { NAME: k.startsWith("os") ? "Online Store" : "Retail Shop", AMOUNT: amt(q * rate) } }, ...extra });
    sale("os-1001", "20250515", 1, "Banarasi Silk Saree Red", 2, 2400, "SHOPIFY #1001", "Shopify order #1001; Razorpay pay_SYNab12cd34ef56");
    sale("os-1002", "20250516", 2, "Cotton Dupatta Indigo", 5, 480, "SHOPIFY #1002", "Razorpay pay_SYNgh78ij90kl12 | Delhivery AWB 1234567890123");
    sale("s-0003", "20250520", 3, "Banarasi Silk Saree Green", 1, 2480, "", "Walk-in");
    sale("os-1004", "20250601", 4, "Kanjeevaram Saree Cream", 1, 6720, "SHOPIFY #1004", "COD via Shiprocket AWB SR-998877");
    sale("s-0005", "20250605", 1, "Cotton Dupatta Indigo", 3, 480, "", "Repeat customer", { ISCANCELLED: "Yes" }); // cancelled: excluded from books
    sale("s-0006", "20250606", 5, "Banarasi Silk Saree Red", 1, 2400, "", "Quotation only", { ISOPTIONAL: "Yes" }); // optional: not in books
    // Receipts allocated against bills; Razorpay settlement with gateway fee.
    V("rct-001", "Receipt", "20250517", { PARTYLEDGERNAME: "Synthetic Customer 1", "ALLLEDGERENTRIES.LIST": [led("Synthetic Customer 1", 5040, bill("OS-1001", 5040, "Agst Ref")), led("Razorpay Clearing", -5040)] });
    V("rct-002", "Receipt", "20250518", { PARTYLEDGERNAME: "Synthetic Customer 2", "ALLLEDGERENTRIES.LIST": [led("Synthetic Customer 2", 1500, bill("OS-1002", 1500, "Agst Ref")), led("Razorpay Clearing", -1500)] }); // partial
    V("jv-settle", "Journal", "20250520", { NARRATION: "Razorpay settlement setl_SYN000111 (fee 2%)", "ALLLEDGERENTRIES.LIST": [led("Razorpay Clearing", 6540), led("Razorpay Gateway Charges", -130.8), led("HDFC Bank (synthetic)", -6409.2)] });
    V("pay-001", "Payment", "20250525", { PARTYLEDGERNAME: "Synthetic Weaver Supplier 1", "ALLLEDGERENTRIES.LIST": [led("Synthetic Weaver Supplier 1", -10000, bill("SW1/INV/0091", -10000, "Agst Ref")), led("HDFC Bank (synthetic)", 10000)] });
    // Sales return.
    V("cn-001", "Credit Note", "20250610", { PARTYLEDGERNAME: "Synthetic Customer 4", REFERENCE: "SHOPIFY #1004 return", "ALLINVENTORYENTRIES.LIST": [inv("Kanjeevaram Saree Cream", 1, 6400, true, "Damaged Goods", "Primary Batch", "pcs", "Sales GST 5%")],
      "ALLLEDGERENTRIES.LIST": [led("Synthetic Customer 4", NaN, bill("OS-1004", NaN, "Agst Ref")), led("Output IGST", -320)] });
    // Job work: fabric out to karigar godown, finished saree in; job work charges booked separately.
    V("mo-001", "Material Out", "20250612", { PARTYLEDGERNAME: "Synthetic Weaver Supplier 3", ORDERNUMBER: "JW-ORD-01", "INVENTORYENTRIESOUT.LIST": [inv("Raw Silk Fabric", 12, 900, false, "Main Location", "SW2-77", "mtr")], "INVENTORYENTRIESIN.LIST": [inv("Raw Silk Fabric", 12, 900, true, "Karigar - Synthetic Weaver A", "SW2-77", "mtr")] });
    V("mi-001", "Material In", "20250701", { PARTYLEDGERNAME: "Synthetic Weaver Supplier 3", ORDERNUMBER: "JW-ORD-01", "INVENTORYENTRIESOUT.LIST": [inv("Raw Silk Fabric", 10, 900, false, "Karigar - Synthetic Weaver A", "SW2-77", "mtr")], "INVENTORYENTRIESIN.LIST": [inv("Patola Saree (job work output)", 2, 6000, true, "Main Location", "JW-ORD-01")] });
    V("jv-jobwork", "Journal", "20250701", { NARRATION: "Job work charges JW-ORD-01", "ALLLEDGERENTRIES.LIST": [led("Job Work Charges", -2400), led("Synthetic Weaver Supplier 3", 2400, bill("JW-ORD-01", 2400))] });
    // Transfer between locations.
    V("sj-001", "Stock Journal", "20250615", { NARRATION: "Move to shop floor", "INVENTORYENTRIESOUT.LIST": [inv("Banarasi Silk Saree Red", 3, 1500, false)], "INVENTORYENTRIESIN.LIST": [inv("Banarasi Silk Saree Red", 3, 1500, true, "Shop Floor")] });
    // Expenses with cost-centre granularity where present.
    const exp = (k: string, date: string, ledger: string, amount: number, narration: string, cc?: string) => V(k, "Journal", date, { NARRATION: narration,
      "ALLLEDGERENTRIES.LIST": [led(ledger, -amount, cc ? { "CATEGORYALLOCATIONS.LIST": { CATEGORY: "Primary Cost Category", "COSTCENTREALLOCATIONS.LIST": { NAME: cc, AMOUNT: amt(-amount) } } } : {}), led("HDFC Bank (synthetic)", amount)] });
    exp("jv-rent", "20250501", "Shop Rent", 35000, "May rent", "Retail Shop");
    exp("jv-pack", "20250520", "Packaging Material", 1800, "Boxes and tissue", "Online Store");
    exp("jv-courier", "20250521", "Courier Charges - Delhivery", 950, "Delhivery invoice DL/25/556 AWB 1234567890123");
    exp("jv-meta", "20250522", "Advertising - Meta Ads", 5000, "Meta ads campaign SYN-CAMP-7", "Online Store");
    exp("jv-salary", "20250531", "Salaries (aggregated)", 60000, "May salaries (aggregate)");
    // Backdated entry: early DATE but entered last (highest MasterID).
    V("pur-003", "Purchase", "20250405", { PARTYLEDGERNAME: "Synthetic Weaver Supplier 1", REFERENCE: "SW1/INV/0088 (late entry)", "ALLINVENTORYENTRIES.LIST": [inv("Banarasi Silk Saree Green", 2, 1550, true, "Main Location", "SW1/INV/0088", "pcs", "Purchase GST 5%")],
      "ALLLEDGERENTRIES.LIST": [led("Synthetic Weaver Supplier 1", NaN, bill("SW1/INV/0088", NaN)), led("Input IGST", -155)] });
    // Entry order (MasterID) follows voucher dates, as merchants usually enter books, except the deliberately late PUR-003.
    const vs = this.collections.Voucher, late = vs.filter((v) => v.GUID === "syn-vch-pur-003");
    const ids = vs.map((v) => Number(v.MASTERID["#text"])).sort((a, b) => a - b);
    [...vs.filter((v) => !late.includes(v)).sort((a, b) => (a.DATE < b.DATE ? -1 : a.DATE > b.DATE ? 1 : 0)), ...late].forEach((v, i) => { v.MASTERID = num(ids[i]); });
    this.recompute();
  }

  /** Closing quantities/values/balances computed from books (cancelled/optional excluded), then one deliberate mismatch. */
  recompute(perturb = true) {
    const books = this.collections.Voucher.filter((v) => v.ISCANCELLED !== "Yes" && v.ISOPTIONAL !== "Yes");
    const toArr = (x: any) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
    const items = new Map(this.collections.StockItem.map((i) => [i.NAME, i]));
    const q = new Map<string, number>(), batch = new Map<string, number>();
    for (const i of this.collections.StockItem) q.set(i.NAME, parseFloat(i.OPENINGBALANCE));
    for (const [guid, bs] of Object.entries(this.batches)) for (const b of bs) batch.set(`${guid}|${b.GODOWNNAME}|${b.BATCHNAME}`, parseFloat(b.OPENINGBALANCE));
    for (const v of books) for (const e of [...toArr(v["ALLINVENTORYENTRIES.LIST"]), ...toArr(v["INVENTORYENTRIESIN.LIST"]), ...toArr(v["INVENTORYENTRIESOUT.LIST"])]) {
      const sign = e.ISDEEMEDPOSITIVE === "Yes" ? 1 : -1, n = parseFloat(e.ACTUALQTY) * sign;
      q.set(e.STOCKITEMNAME, (q.get(e.STOCKITEMNAME) ?? 0) + n);
      const it = items.get(e.STOCKITEMNAME)!, ba = toArr(e["BATCHALLOCATIONS.LIST"])[0];
      const k = `${it.GUID}|${ba.GODOWNNAME}|${ba.BATCHNAME}`;
      batch.set(k, (batch.get(k) ?? 0) + n);
    }
    for (const i of this.collections.StockItem) {
      const unit = i.BASEUNITS, closing = q.get(i.NAME) ?? 0, rate = parseFloat(i.OPENINGRATE) || 1500;
      i.CLOSINGBALANCE = qty(closing, unit); i.CLOSINGVALUE = amt(-closing * rate); i.CLOSINGRATE = `${amt(rate)}/${unit}`;
    }
    this.batches = {};
    for (const [k, n] of batch) {
      const [guid, godown, name] = k.split("|");
      const it = this.collections.StockItem.find((x) => x.GUID === guid)!;
      (this.batches[guid] ??= []).push({ NAME: name, BATCHNAME: name, GODOWNNAME: godown, STOCKITEMNAME: it.NAME, CLOSINGBALANCE: qty(n, it.BASEUNITS) });
    }
    if (perturb) {
      // A physical-count adjustment never entered as a voucher: native closing differs from reconstruction.
      const cd = this.collections.StockItem.find((x) => x.GUID === "syn-item-cd")!;
      cd.CLOSINGBALANCE = qty(parseFloat(cd.CLOSINGBALANCE) - 1, "pcs");
    }
    // Ledger closing balances and bill-wise outstanding from ledger entries.
    const bal = new Map<string, number>(), bills = new Map<string, number>();
    for (const l of this.collections.Ledger) bal.set(l.NAME, parseFloat(l.OPENINGBALANCE));
    const allocs = (v: Obj) => toArr(v["ALLINVENTORYENTRIES.LIST"]).flatMap((e: Obj) => toArr(e["ACCOUNTINGALLOCATIONS.LIST"]));
    for (const v of books) for (const e of [...toArr(v["ALLLEDGERENTRIES.LIST"]), ...allocs(v)]) {
      bal.set(e.LEDGERNAME, (bal.get(e.LEDGERNAME) ?? 0) + parseFloat(e.AMOUNT));
      for (const b of toArr(e["BILLALLOCATIONS.LIST"])) { const k = `${e.LEDGERNAME}|${b.NAME}`; bills.set(k, (bills.get(k) ?? 0) + parseFloat(b.AMOUNT)); }
    }
    for (const l of this.collections.Ledger) l.CLOSINGBALANCE = amt(bal.get(l.NAME) ?? 0);
    this.bills = {};
    for (const [k, n] of bills) {
      const [ledger, ref] = k.split("|");
      const l = this.collections.Ledger.find((x) => x.NAME === ledger)!;
      if (Math.abs(n) > 0.004) (this.bills[l.GUID] ??= []).push({ NAME: ref, PARENT: ledger, CLOSINGBALANCE: amt(n), BILLDATE: "20250501" });
    }
  }

  /** Answers a Bridge shop-import request exactly as built by shopRequest. */
  answer(requestXml: string): string {
    const type = /<COLLECTION NAME="BridgeShopSource"><TYPE>(\w+)<\/TYPE>/.exec(requestXml)?.[1];
    if (!type) return envelope("", 0);
    if (!/<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(requestXml)) return envelope("", 0);
    const from = Number(/\$MasterID &gt; (\d+) AND/.exec(requestXml)?.[1] ?? 0);
    const to = Number(/\$MasterID &lt;= (\d+)/.exec(requestXml)?.[1] ?? Infinity);
    const parent = /NAME="BridgeShopParentGUID">\$GUID = &quot;([^&]+)&quot;/.exec(requestXml)?.[1];
    const company = /NAME="BridgeShopCompany">\$GUID = &quot;([^&]+)&quot;/.exec(requestXml)?.[1];
    let rows: Obj[] = parent ? (type === "Bill" ? this.bills[parent] : this.batches[parent]) ?? [] : this.collections[type] ?? [];
    if (company) rows = rows.filter((r) => r.GUID === company);
    if (!parent) rows = rows.filter((r) => Number(r.MASTERID["#text"]) > from && Number(r.MASTERID["#text"]) <= to);
    if (/<ID>BridgeShopSummary<\/ID>/.test(requestXml)) {
      const all = this.collections[type] ?? [];
      return envelope(xml({ BRIDGESHOPSUMMARY: { BUCKET: "shop", ROWCOUNT: String(all.length), LASTID: String(Math.max(0, ...all.map((r) => Number(r.MASTERID["#text"])))), VERSIONTOTAL: String(all.reduce((s, r) => s + Number(r.ALTERID["#text"]), 0)) } }), 1);
    }
    const tag = type.toUpperCase();
    return envelope(rows.length ? xml({ [tag]: rows }) : "", 1);
  }
}

const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: "@_", suppressEmptyNode: false });
const xml = (o: Obj) => builder.build(o);
const envelope = (body: string, status: number) => `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>${status}</STATUS></HEADER><BODY><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;

/** A synthetic Bridge: an ERP connection row, a device with a loaded company, async jobs, and fault injection. */
export class SyntheticBridgeChannel implements BridgeReadChannel {
  connections = new Map<string, BridgeConnectionFacts>();
  jobs = new Map<string, { plan: ConnectorPlan; device: string; polls: number; key: string; task: TallyReadTask }>();
  byKey = new Map<string, string>();
  plansSeen: ConnectorPlan[] = [];
  polls = 1;
  /** device id → loaded company (what Tally actually has open on that computer) */
  loaded = new Map<string, TallyCompanySim>();
  fault: null | "oversized" | "malformed" | "line_error" | "offline" | "oversized_once" = null;
  constructor() {}
  async describeConnection(ref: TallyReadRef) { return this.connections.get(ref.erpConnectionId) ?? null; }
  async enqueueRead(input: Parameters<BridgeReadChannel["enqueueRead"]>[0]) {
    const task = parseTallyReadTask(input.kind, input.payload);
    const { ref, query } = task;
    const connection = this.connections.get(ref.erpConnectionId);
    if (!connection || connection.deviceId !== ref.deviceId || connection.companyGuid !== ref.companyGuid || connection.status !== "connected")
      throw new Error("Bridge connection scope mismatch");
    const plan = shopPlan({ provider: "tally", config: { company: connection.company, companyGuid: connection.companyGuid } }, query);
    this.plansSeen.push(plan);
    const existing = this.byKey.get(input.idempotencyKey);
    if (existing) return { jobId: existing };
    const jobId = `bridge-job-${this.jobs.size + 1}`;
    this.jobs.set(jobId, { plan, device: ref.deviceId, polls: 0, key: input.idempotencyKey, task });
    this.byKey.set(input.idempotencyKey, jobId);
    return { jobId };
  }
  async jobStatus(jobId: string, task: TallyReadTask) {
    const ref = task.ref;
    const j = this.jobs.get(jobId);
    if (!j || j.task.kind !== task.kind || JSON.stringify(tallyTaskPayload(j.task)) !== JSON.stringify(tallyTaskPayload(task))) return null;
    const connection = this.connections.get(ref.erpConnectionId);
    if (!connection || connection.deviceId !== ref.deviceId || connection.companyGuid !== ref.companyGuid || connection.status !== "connected")
      return { state: "failed" as const, errorCode: "scope_mismatch" };
    if (j.polls++ < this.polls) return { state: (j.polls === 1 ? "queued" : "running") as "queued" | "running" };
    if (this.fault === "offline") return { state: "failed" as const, errorCode: "device_offline", error: "Bridge device did not respond" };
    const instr = j.plan.instruction as Record<string, any>;
    const co = this.loaded.get(j.device);
    // The device's own pre-check: the open company must be the pinned company GUID.
    if (!co || co.guid !== instr.expectedCompanyGuid) return { state: "failed" as const, errorCode: "tally_company_mismatch", error: "Pinned Tally company identity was not verified; operation not sent" };
    if (this.fault === "malformed") return { state: "done" as const, xml: "<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION><LEDGER>" };
    if (this.fault === "line_error") return { state: "done" as const, xml: "<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION/><LINEERROR>Could not find Report</LINEERROR></DATA></BODY></ENVELOPE>" };
    const answer = co.answer(String(instr.body));
    if (this.fault === "oversized" || (this.fault === "oversized_once" && /BridgeShopRange/.test(String(instr.body)) && !/BridgeShopSummary/.test(String(instr.body)) && this.windowWidth(String(instr.body)) > 5)) {
      return { state: "done" as const, xml: answer.replace("</COLLECTION>", `<PADDING>${"x".repeat(2_100_000)}</PADDING></COLLECTION>`) };
    }
    return { state: "done" as const, xml: answer };
  }
  private windowWidth(body: string) {
    const from = Number(/\$MasterID &gt; (\d+) AND/.exec(body)?.[1] ?? 0), to = Number(/\$MasterID &lt;= (\d+)/.exec(body)?.[1] ?? 0);
    return to - from;
  }
}
