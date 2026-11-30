import {parseShopReply} from "./tally-shop";
/**
 * TallyPrime connector.
 *
 * TallyPrime exposes an XML-over-HTTP server on the computer it runs on
 * (default port 9000, enabled under F1 > Settings > Connectivity). The Bridge
 * agent on that computer posts the envelopes built here to localhost and hands
 * back Tally's reply; this module parses it. Nothing here runs on the agent.
 */

import type { AgentInstructionResult } from "../types";
import { parseTallyReceipts } from "./tally-receipts";
import { scalarText, tallyCollectionObjects } from "./xml";
import {
  BaseConnector,
  type ConnectorPlan,
  type ErpCapabilities,
  type ErpOperation,
  type ErpReturn,
  type ErpAdjustment,
  type ErpVoucher,
  type ErpSettlement,
  type TallyVoucherType,
  type InterpretedResult,
} from "./connector";

export const TALLY_DEFAULT_PORT = 9000;

/** Stable identity written into Tally's REMOTEID attribute for every voucher. */
export function tallyVoucherRemoteId(localId: string): string {
  const candidate = `threadflo-${localId}`;
  if (!/^threadflo-[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(candidate)) {
    throw new Error("Invalid Threadflo voucher identity");
  }
  return candidate;
}

export function tallyLocalIdFromRemoteId(remoteId: string): string | null {
  if (!remoteId.startsWith("threadflo-")) return null;
  const localId = remoteId.slice("threadflo-".length);
  try {
    return tallyVoucherRemoteId(localId) === remoteId ? localId : null;
  } catch {
    return null;
  }
}

export function xmlEscape(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Tally rejects control characters other than tab/newline.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

const amount = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const tallyDate = (iso: string) => iso.slice(0, 10).replace(/-/g, "");
const tag = (name: string, value: string | number | null | undefined) => `<${name}>${xmlEscape(value)}</${name}>`;

function exportCollection(id: string, type: string, fetch: string[], company?: string | null, filter?: string) {
  const company_ = company ? tag("SVCURRENTCOMPANY", company) : "";
  const filterXml = filter ? `<FILTERS>BridgeFilter</FILTERS>` : "";
  const systemXml = filter ? `<SYSTEM TYPE="Formulae" NAME="BridgeFilter">${xmlEscape(filter)}</SYSTEM>` : "";
  return [
    "<ENVELOPE>",
    "<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE>",
    `<ID>${xmlEscape(id)}</ID></HEADER>`,
    "<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>",
    company_,
    "</STATICVARIABLES><TDL><TDLMESSAGE>",
    `<COLLECTION NAME="${xmlEscape(id)}" ISMODIFY="No"><TYPE>${xmlEscape(type)}</TYPE>`,
    `<FETCH>${fetch.map(xmlEscape).join(",")}</FETCH>${filterXml}</COLLECTION>`,
    systemXml,
    "</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>",
  ].join("");
}

export const tallyRequests = {
  voucherByNativeId: (company: string, guid: string) => {
    if (!/^[A-Za-z0-9-]{1,150}$/.test(guid)) throw Error("A native voucher GUID is required");
    return exportCollection("Threadflo Historical Original", "Voucher", ["*", "ALLLEDGERENTRIES.*", "ALLINVENTORYENTRIES.*", "ALLLEDGERENTRIES.BILLALLOCATIONS.*"], company, `$GUID = "${guid}"`);
  },
  companies: () => exportCollection("Threadflo Companies", "Company", ["NAME", "GUID", "STARTINGFROM"]),
  ledgers: (company?: string | null) => exportCollection("Threadflo Ledgers", "Ledger", ["NAME", "PARENT", "GUID", "ALTERID"], company),
  parties: (company: string | null | undefined, group: "Sundry Debtors" | "Sundry Creditors") =>
    exportCollection(`Threadflo ${group}`, "Ledger", ["NAME", "PARENT", "PARTYGSTIN", "GUID", "ALTERID"], company).replace("<FETCH>", `<CHILDOF>${group}</CHILDOF><BELONGSTO>Yes</BELONGSTO><FETCH>`),
  stockItems: (company?: string | null) =>
    exportCollection("Threadflo Stock Items", "StockItem", ["NAME", "BASEUNITS", "CLOSINGBALANCE", "GUID", "ALTERID"], company),
  receipts: (company: string) => exportCollection("Threadflo Receipts", "Voucher", ["GUID", "REMOTEGUID", "ALTERID", "DATE", "VOUCHERTYPENAME", "ISCANCELLED", "ALLLEDGERENTRIES.*"], company, '$VoucherTypeName = "Receipt"'),
  voucherByRemoteId: (company: string, kind: TallyVoucherType, remoteId: string) => {
    if (tallyLocalIdFromRemoteId(remoteId) === null) throw new Error("Invalid Threadflo voucher identity");
    return exportCollection(
      `Threadflo ${kind} Readback`,
      "Voucher",
      ["REMOTEGUID", "GUID", "MASTERID", "ALTERID", "DATE", "VOUCHERTYPENAME", "VOUCHERNUMBER", "PARTYLEDGERNAME", "AMOUNT", "ISCANCELLED", "ALLINVENTORYENTRIES.*", "ALLLEDGERENTRIES.*", "LEDGERENTRIES.*"],
      company,
      // REMOTEID is the import/export attribute. Tally stores an imported
      // identity in RemoteGUID; GUID is its separate local object identity.
      // A local object may itself have the external GUID on older imports.
      `($RemoteGUID = "${remoteId}" OR $GUID = "${remoteId}") AND $VoucherTypeName = "${kind}"`,
    );
  },
};

type VoucherKind = "Sales" | "Purchase" | "Credit Note" | "Debit Note";

/**
 * Builds an inventory voucher import. Tally signs: debits are negative amounts
 * with ISDEEMEDPOSITIVE=Yes; credits are positive with ISDEEMEDPOSITIVE=No.
 *
 * REMOTEID is set from the Threadflo record id so the voucher carries a stable
 * identity in Tally and a retried post can be recognised.
 */
export function buildVoucherXml(
  kind: VoucherKind,
  voucher: ErpVoucher,
  opts: {
    company?: string | null;
    itemLedger: string;
    partyLedger: string;
    taxLedgers: { cgst: string; sgst: string; igst: string };
    roundOffLedger?: string;
    godown?: string | null;
  },
): string {
  // Sales and purchase-returns (debit notes) credit stock; purchases and sales-returns debit it.
  const partyIsDebit = kind === "Sales" || kind === "Debit Note";
  const sign = (debit: boolean, n: number) => (debit ? -Math.abs(n) : Math.abs(n));
  const deemed = (debit: boolean) => (debit ? "Yes" : "No");
  const itemDebit = !partyIsDebit;

  const inventory = voucher.lines.map((line) => {
    const qty = `${line.quantity} ${line.unit || "pcs"}`;
    const godown = line.godown || opts.godown;
    const gstRates = voucher.gstRegistration || voucher.preserveSourceTax ? [
      ["Integrated Tax", line.gstPercent],
      ["Central Tax", line.gstPercent / 2],
      ["State Tax", line.gstPercent / 2],
    ].map(([duty, rate]) => `<RATEDETAILS.LIST>${tag("GSTRATEDUTYHEAD", duty)}${tag("GSTRATEVALUATIONTYPE", "Based on Value")}${tag("GSTRATE", rate)}</RATEDETAILS.LIST>`).join("") : "";
    return [
      "<ALLINVENTORYENTRIES.LIST>",
      tag("STOCKITEMNAME", line.itemName),
      (voucher.gstRegistration || voucher.preserveSourceTax) && line.hsn ? tag("GSTHSNNAME", line.hsn) : "",
      voucher.preserveSourceTax && line.gstTaxability ? tag("GSTOVRDNTAXABILITY", line.gstTaxability) : "",
      gstRates,
      tag("ISDEEMEDPOSITIVE", deemed(itemDebit)),
      tag("RATE", `${amount(line.rate)}/${line.unit || "pcs"}`),
      line.discountPercent ? tag("DISCOUNT", line.discountPercent) : "",
      tag("AMOUNT", amount(sign(itemDebit, line.taxable))),
      tag("ACTUALQTY", qty),
      tag("BILLEDQTY", qty),
      godown
        ? `<BATCHALLOCATIONS.LIST>${tag("GODOWNNAME", godown)}${tag("BATCHNAME", "Primary Batch")}${tag("AMOUNT", amount(sign(itemDebit, line.taxable)))}${tag("ACTUALQTY", qty)}${tag("BILLEDQTY", qty)}</BATCHALLOCATIONS.LIST>`
        : "",
      "<ACCOUNTINGALLOCATIONS.LIST>",
      tag("LEDGERNAME", opts.itemLedger),
      tag("ISDEEMEDPOSITIVE", deemed(itemDebit)),
      tag("AMOUNT", amount(sign(itemDebit, line.taxable))),
      "</ACCOUNTINGALLOCATIONS.LIST>",
      "</ALLINVENTORYENTRIES.LIST>",
    ].join("");
  });

  const ledger = (name: string, debit: boolean, value: number, party = false) =>
    value === 0 && !party
      ? ""
      : [
          "<LEDGERENTRIES.LIST>",
          tag("LEDGERNAME", name),
          tag("ISDEEMEDPOSITIVE", deemed(debit)),
          party ? tag("ISPARTYLEDGER", "Yes") : "",
          tag("AMOUNT", amount(sign(debit, value))),
          party ? `<BILLALLOCATIONS.LIST>${tag("NAME", voucher.againstNumber || voucher.number)}${tag("BILLTYPE", voucher.againstNumber ? "Agst Ref" : "New Ref")}${tag("AMOUNT", amount(sign(debit, value)))}</BILLALLOCATIONS.LIST>` : "",
          "</LEDGERENTRIES.LIST>",
        ].join("");

  const taxDebit = itemDebit;
  const roundOffDebit = voucher.roundOff < 0 ? !taxDebit : taxDebit;
  const remoteId = tallyVoucherRemoteId(voucher.localId);
  const company = opts.company ? tag("SVCURRENTCOMPANY", opts.company) : "";

  return [
    "<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>",
    `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES>${company}</STATICVARIABLES></REQUESTDESC>`,
    '<REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `<VOUCHER REMOTEID="${xmlEscape(remoteId)}" VCHTYPE="${kind}" ACTION="Create" OBJVIEW="Invoice Voucher View">`,
    tag("DATE", tallyDate(voucher.date)),
    tag("VOUCHERTYPENAME", kind),
    tag("VOUCHERNUMBER", voucher.number),
    voucher.reference ? tag("REFERENCE", voucher.reference) : "",
    kind === "Purchase" && voucher.reference ? tag("REFERENCEDATE", tallyDate(voucher.date)) : "",
    voucher.againstNumber ? tag("REFERENCE", voucher.againstNumber) : "",
    tag("PARTYLEDGERNAME", opts.partyLedger),
    voucher.party.gstin ? tag("PARTYGSTIN", voucher.party.gstin) : "",
    voucher.gstRegistration ? tag("CMPGSTIN", voucher.gstRegistration.sellerGstin) : "",
    voucher.gstRegistration ? tag("PLACEOFSUPPLY", voucher.gstRegistration.placeOfSupply) : "",
    tag("PERSISTEDVIEW", "Invoice Voucher View"),
    tag("ISINVOICE", "Yes"),
    tag("NARRATION", voucher.narration || `Posted from Threadflo (${voucher.number})`),
    ledger(opts.partyLedger, partyIsDebit, voucher.total, true),
    ...inventory,
    voucher.charges ? ledger(opts.itemLedger, voucher.charges < 0 ? !itemDebit : itemDebit, Math.abs(voucher.charges)) : "",
    ledger(opts.taxLedgers.cgst, taxDebit, voucher.cgst),
    ledger(opts.taxLedgers.sgst, taxDebit, voucher.sgst),
    ledger(opts.taxLedgers.igst, taxDebit, voucher.igst),
    voucher.roundOff ? ledger(opts.roundOffLedger || "Round Off", roundOffDebit, Math.abs(voucher.roundOff)) : "",
    "</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>",
  ].join("");
}

/** Ledger-only debit/credit note. Tally's Accounting Voucher View has no stock
 * entries: https://help.tallysolutions.com/sample-xml/ */
export function buildAdjustmentXml(v: ErpAdjustment, opts: { company: string; partyLedger: string; itemLedger: string; taxLedgers: {cgst:string;sgst:string;igst:string}; roundOffLedger: string }) {
  const values=[v.delta,v.base,v.cgst,v.sgst,v.igst,v.roundOff];
  if(values.some(n=>!Number.isFinite(n)||Math.abs(Math.round(n*100)-n*100)>0.000001)||!v.delta||Math.abs(v.delta-v.base-v.cgst-v.sgst-v.igst-v.roundOff)>0.001||!opts.company.trim()||!opts.partyLedger.trim()||!opts.itemLedger.trim()||opts.partyLedger===opts.itemLedger||!v.againstNumber.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw Error('Review the signed financial adjustment and exact accounting ledgers.');
  const kind=v.delta<0?'Debit Note':'Credit Note';
  const entry=(ledger:string,value:number,party=false)=>{
    if(!value)return '';
    if(!ledger.trim())throw Error('Choose the exact adjustment/GST ledger.');
    return `<ALLLEDGERENTRIES.LIST>${tag('LEDGERNAME',ledger)}${tag('ISDEEMEDPOSITIVE',value<0?'Yes':'No')}${tag('ISPARTYLEDGER',party?'Yes':'No')}${tag('AMOUNT',amount(value))}${party?`<BILLALLOCATIONS.LIST>${tag('NAME',v.againstNumber)}<BILLTYPE>Agst Ref</BILLTYPE>${tag('AMOUNT',amount(value))}</BILLALLOCATIONS.LIST>`:''}</ALLLEDGERENTRIES.LIST>`;
  };
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES>${tag('SVCURRENTCOMPANY',opts.company)}</STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${xmlEscape(tallyVoucherRemoteId(v.localId))}" VCHTYPE="${kind}" ACTION="Create" OBJVIEW="Accounting Voucher View">${tag('DATE',tallyDate(v.date))}${tag('VOUCHERTYPENAME',kind)}${tag('VOUCHERNUMBER',v.number)}${tag('REFERENCE',v.againstNumber)}${tag('PARTYLEDGERNAME',opts.partyLedger)}<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE>${tag('NARRATION',v.narration)}${entry(opts.partyLedger,v.delta,true)}${entry(opts.itemLedger,-v.base)}${entry(opts.taxLedgers.cgst,-v.cgst)}${entry(opts.taxLedgers.sgst,-v.sgst)}${entry(opts.taxLedgers.igst,-v.igst)}${entry(opts.roundOffLedger,-v.roundOff)}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

/** Accounting-only settlement; it never moves stock or initiates a bank transfer. */
export function buildSettlementXml(p: ErpSettlement, company: string): string {
  if (!["Receipt", "Payment"].includes(p.kind) || !Number.isFinite(p.amount) || p.amount <= 0 || Math.abs(Math.round(p.amount * 100) - p.amount * 100) > 0.000001 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || !p.partyLedger.trim() || !p.paymentLedger.trim() || !p.billReference.trim() || p.partyLedger === p.paymentLedger)
    throw Error("A settlement needs an exact party, bill, payment ledger, date and positive amount.");
  const incoming = p.kind === "Receipt";
  const allocations = p.allocations || [{ billReference: p.billReference, amount: p.amount }];
  if (!allocations.length || allocations.length > 100 || allocations.some(a => !a.billReference.trim() || !Number.isFinite(a.amount) || a.amount <= 0 || Math.abs(a.amount * 100 - Math.round(a.amount * 100)) > 0.000001)
    || new Set(allocations.map(a => a.billReference)).size !== allocations.length || allocations.reduce((n, a) => n + Math.round(a.amount * 100), 0) !== Math.round(p.amount * 100)) throw Error("Settlement bill allocations must be distinct and equal the one payment amount");
  const entry = (name: string, debit: boolean, bill: boolean) => `<ALLLEDGERENTRIES.LIST>${tag("LEDGERNAME", name)}${tag("ISDEEMEDPOSITIVE", debit ? "Yes" : "No")}${tag("ISPARTYLEDGER", bill ? "Yes" : "No")}${tag("AMOUNT", amount(debit ? -p.amount : p.amount))}${bill ? allocations.map(a => `<BILLALLOCATIONS.LIST>${tag("NAME",a.billReference)}<BILLTYPE>Agst Ref</BILLTYPE>${tag("AMOUNT",amount(debit ? -a.amount : a.amount))}</BILLALLOCATIONS.LIST>`).join("") : ""}</ALLLEDGERENTRIES.LIST>`;
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES>${tag("SVCURRENTCOMPANY",company)}</STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${xmlEscape(tallyVoucherRemoteId(p.localId))}" VCHTYPE="${p.kind}" ACTION="Create" OBJVIEW="Accounting Voucher View">${tag("DATE",tallyDate(p.date))}${tag("VOUCHERTYPENAME",p.kind)}${tag("VOUCHERNUMBER",p.number)}${tag("PARTYLEDGERNAME",p.partyLedger)}<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE>${tag("NARRATION",`Recorded in Threadflo (${p.number})`)}${entry(p.partyLedger,!incoming,true)}${entry(p.paymentLedger,incoming,false)}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

function voucherNodes(node: Record<string,unknown>, key: string): Record<string,unknown>[] {
  const raw=node[key];
  if(raw===undefined||raw==="")return [];
  return (Array.isArray(raw)?raw:[raw]).filter((v):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v));
}

// ---------------------------------------------------------------------------
// Response parsing (Tally replies are small; a tolerant regex reader is enough
// and avoids shipping an XML parser to the edge).
// ---------------------------------------------------------------------------

function decode(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&")
    .trim();
}

export function readTag(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml);
  return match ? decode(match[1]) : null;
}

export function readAll(xml: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

/** Objects in an export collection, e.g. <LEDGER NAME="Sales"> blocks. */
export function readObjects(xml: string, objectTag: string): { name: string; fields: Record<string, string> }[] {
  const re = new RegExp(`<${objectTag}\\s+NAME="([^"]*)"[^>]*>([\\s\\S]*?)</${objectTag}>`, "gi");
  const out: { name: string; fields: Record<string, string> }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const fields: Record<string, string> = {};
    const fieldRe = /<([A-Z.]+)(?:\s[^>]*)?>([^<]*)<\/\1>/g;
    let f: RegExpExecArray | null;
    while ((f = fieldRe.exec(m[2]))) fields[f[1]] = decode(f[2]);
    out.push({ name: decode(m[1]), fields });
  }
  return out;
}

export type TallyImportResult = {
  created: number;
  altered: number;
  errors: number;
  exceptions: number;
  lastVoucherId: string | null;
  lineErrors: string[];
};

export function parseImportResponse(xml: string): TallyImportResult {
  const num = (name: string) => Number(readTag(xml, name) ?? 0) || 0;
  return {
    created: num("CREATED"),
    altered: num("ALTERED"),
    errors: num("ERRORS"),
    exceptions: num("EXCEPTIONS"),
    lastVoucherId: readTag(xml, "LASTVCHID"),
    lineErrors: readAll(xml, "LINEERROR").map(decode),
  };
}

/** Maps Tally's own error sentences to stable codes for messages.ts. */
export function classifyTallyError(text: string): string {
  const t = text.toLowerCase();
  if (/ledger .*does not exist|could not find ledger/.test(t)) return "tally_missing_ledger";
  if (/stock item .*does not exist|could not find stock item/.test(t)) return "tally_missing_item";
  if (/no (company|accessible company)|company .*not (open|loaded)/.test(t)) return "tally_no_company";
  if (/voucher date .*(outside|before)|period/.test(t)) return "tally_period_closed";
  if (/already exists|duplicate/.test(t)) return "tally_duplicate";
  return "tally_rejected";
}

// ---------------------------------------------------------------------------
// Connector
// ---------------------------------------------------------------------------

export class TallyConnector extends BaseConnector {
  readonly provider = "tally";
  readonly capabilities: ErpCapabilities = {
    supportsSales: true,
    supportsPurchases: true,
    supportsReturns: true,
    supportsInventory: true,
    supportsMasters: true,
    supportsPayments: true,
    supportsWebhooks: false,
    requiresBridge: true,
  };

  private get port() {
    const port = Number(this.settings.config.port);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : TALLY_DEFAULT_PORT;
  }

  private get host() {
    const host = String(this.settings.config.host || "127.0.0.1");
    return host;
  }

  private get company(): string | null {
    const c = this.settings.config.company;
    return typeof c === "string" && c.trim() ? c.trim() : null;
  }

  private post(body: string, timeoutMs = 15000) {
    const companyGuid = this.settings.config.companyGuid || this.settings.config.expectedCompanyGuid;
    return { transport: "local_http" as const, host: this.host, port: this.port, method: "POST" as const, path: "/", contentType: "text/xml; charset=utf-8", body, timeoutMs,
      ...(this.company && companyGuid ? { expectedCompany: this.company, expectedCompanyGuid: String(companyGuid) } : {}) };
  }

  private map(kind: "sales_ledger" | "purchase_ledger" | "customer_account" | "supplier_account" | "inventory_location", key: string, fallback: string) {
    return this.settings.mappings[kind]?.[key] || this.settings.mappings[kind]?.default || fallback;
  }

  private taxLedgers(direction: "output" | "input") {
    const gst = this.settings.mappings.gst_ledger ?? {};
    const label = direction === "output" ? "Output" : "Input";
    return {
      cgst: gst[`${direction}_cgst`] || `${label} CGST`,
      sgst: gst[`${direction}_sgst`] || `${label} SGST`,
      igst: gst[`${direction}_igst`] || `${label} IGST`,
    };
  }

  healthCheck(): ConnectorPlan<{ company?: string }> {
    return { operation: "health_check", category: "erp", direction: "check", idempotent: true, title: "Check TallyPrime", instruction: this.post(tallyRequests.companies(), 8000) };
  }

  getLedgers(): ConnectorPlan<{ ledgers: { name: string; parent?: string }[] }> {
    return { operation: "get_ledgers", category: "erp", direction: "pull", idempotent: true, title: "Ledgers ← Tally", instruction: this.post(tallyRequests.ledgers(this.company), 30000) };
  }

  getCustomers(): ConnectorPlan<{ parties: string[] }> {
    return { operation: "get_customers", category: "erp", direction: "pull", idempotent: true, title: "Customers ← Tally", instruction: this.post(tallyRequests.parties(this.company, "Sundry Debtors"), 30000) };
  }

  getSuppliers(): ConnectorPlan<{ parties: string[] }> {
    return { operation: "get_suppliers", category: "erp", direction: "pull", idempotent: true, title: "Suppliers ← Tally", instruction: this.post(tallyRequests.parties(this.company, "Sundry Creditors"), 30000) };
  }

  getItems(): ConnectorPlan<{ items: { name: string; unit?: string }[] }> {
    return { operation: "get_items", category: "erp", direction: "pull", idempotent: true, title: "Items ← Tally", instruction: this.post(tallyRequests.stockItems(this.company), 60000) };
  }

  getInventory(): ConnectorPlan<{ items: { name: string; closing?: string }[] }> {
    return { ...this.getItems(), operation: "get_inventory", title: "Inventory ← Tally" };
  }

  getSale(localId: string): ConnectorPlan<{ matches: Record<string, string>[]; matchCount: number }> {
    if (!this.company) return this.unsupported("get_sale");
    return {
      operation: "get_sale",
      category: "erp",
      direction: "pull",
      idempotent: true,
      title: "Reconcile sales voucher in Tally",
      instruction: this.post(tallyRequests.voucherByRemoteId(this.company, "Sales", tallyVoucherRemoteId(localId)), 30000),
    };
  }

  getPurchase(localId: string): ConnectorPlan<{ matches: Record<string, string>[]; matchCount: number }> {
    if (!this.company) return this.unsupported("get_purchase");
    return {
      operation: "get_purchase",
      category: "erp",
      direction: "pull",
      idempotent: true,
      title: "Reconcile purchase voucher in Tally",
      instruction: this.post(tallyRequests.voucherByRemoteId(this.company, "Purchase", tallyVoucherRemoteId(localId)), 30000),
    };
  }

  getVoucher(localId: string, kind: TallyVoucherType): ConnectorPlan {
    return { operation: "get_voucher", category: "erp", direction: "pull", idempotent: true,
      title: `Read ${kind} identity in Tally`, instruction: this.post(tallyRequests.voucherByRemoteId(this.company!, kind, tallyVoucherRemoteId(localId)), 30000) };
  }

  createSettlement(payment: ErpSettlement): ConnectorPlan<{ remoteId?: string }> {
    return { operation: "create_settlement", category: "erp", direction: "push", idempotent: false,
      title: `${payment.kind} ${payment.number} → Tally`, instruction: this.post(buildSettlementXml(payment, this.company!)) };
  }

  getPayments(): ConnectorPlan {
    if (!this.company) return this.unsupported("get_payments");
    return { operation: "get_payments", category: "erp", direction: "pull", idempotent: true, title: "Receipt allocations ← Tally", instruction: this.post(tallyRequests.receipts(this.company), 60000) };
  }

  createSale(sale: ErpVoucher): ConnectorPlan<{ remoteId?: string }> {
    const xml = buildVoucherXml("Sales", sale, {
      company: this.company,
      itemLedger: this.map("sales_ledger", "default", "Sales"),
      partyLedger: sale.party.ledgerName || this.map("customer_account", sale.party.name, sale.party.name),
      roundOffLedger: this.settings.mappings.gst_ledger?.round_off,
      taxLedgers: this.taxLedgers("output"),
      godown: this.map("inventory_location", "default", ""),
    });
    return { operation: "create_sale", category: "erp", direction: "push", idempotent: false, title: `Sales ${sale.number} → Tally`, instruction: this.post(xml) };
  }

  createPurchase(purchase: ErpVoucher): ConnectorPlan<{ remoteId?: string }> {
    const xml = buildVoucherXml("Purchase", purchase, {
      company: this.company,
      itemLedger: this.map("purchase_ledger", "default", "Purchase"),
      partyLedger: purchase.party.ledgerName || this.map("supplier_account", purchase.party.name, purchase.party.name),
      taxLedgers: this.taxLedgers("input"),
      godown: this.map("inventory_location", "default", ""),
    });
    return { operation: "create_purchase", category: "erp", direction: "push", idempotent: false, title: `Purchase ${purchase.number} → Tally`, instruction: this.post(xml) };
  }

  createReturn(ret: ErpReturn): ConnectorPlan<{ remoteId?: string }> {
    const sales = ret.kind === "sales_return";
    const xml = buildVoucherXml(sales ? "Credit Note" : "Debit Note", ret, {
      company: this.company,
      itemLedger: sales ? this.map("sales_ledger", "default", "Sales") : this.map("purchase_ledger", "default", "Purchase"),
      partyLedger: ret.party.ledgerName || (sales ? this.map("customer_account", ret.party.name, ret.party.name) : this.map("supplier_account", ret.party.name, ret.party.name)),
      taxLedgers: this.taxLedgers(sales ? "output" : "input"),
      roundOffLedger: this.settings.mappings.gst_ledger?.round_off,
      godown: this.map("inventory_location", "default", ""),
    });
    return { operation: "create_return", category: "erp", direction: "push", idempotent: false, title: `${sales ? "Sales return" : "Purchase return"} ${ret.number} → Tally`, instruction: this.post(xml) };
  }

  createAdjustment(v: ErpAdjustment): ConnectorPlan<{remoteId?:string}> {
    const xml=buildAdjustmentXml(v,{company:this.company||'',partyLedger:v.party.ledgerName||this.map('supplier_account',v.party.name,v.party.name),itemLedger:this.map('purchase_ledger','default',''),taxLedgers:this.taxLedgers('input'),roundOffLedger:this.settings.mappings.gst_ledger?.round_off||''});
    return {operation:'create_return',category:'erp',direction:'push',idempotent:false,title:`Amount correction ${v.number} → Tally`,instruction:this.post(xml)};
  }

  sync(): ConnectorPlan[] {
    return [this.healthCheck(), this.getLedgers()];
  }

  interpret(operation: ErpOperation, result: AgentInstructionResult): InterpretedResult {
    const failed = this.transportFailure(result);
    if (failed) {
      return { ...failed, code: result.code === "connect_refused" ? "tally_not_running" : failed.code };
    }
    const body = result.body ?? "";
    if (/<LINEERROR>/i.test(body)) {
      const lineErrors = readAll(body, "LINEERROR").map(decode);
      return { ok: false, summary: "Tally rejected the request", code: classifyTallyError(lineErrors[0] || ""), detail: lineErrors.join("\n") };
    }

    let collectionObjects: ReturnType<typeof tallyCollectionObjects> | null = null;
    if (["get_items", "get_inventory", "get_customers", "get_suppliers", "get_ledgers", "get_sale", "get_purchase", "get_voucher"].includes(operation)) {
      try {
        const objectTag = operation === "get_items" || operation === "get_inventory" ? "STOCKITEM"
          : operation === "get_sale" || operation === "get_purchase" || operation === "get_voucher" ? "VOUCHER"
          : "LEDGER";
        collectionObjects = tallyCollectionObjects(body, objectTag);
      }
      catch (error) { return { ok: false, code: "tally_unexpected", summary: "Source collection was not accepted", detail: error instanceof Error ? error.message : "Invalid collection" }; }
    }

    switch (operation) {
      case "get_shop_data": {
        try {return {ok:true,summary:"Read-only shop collection received",data:parseShopReply(body) as unknown as Record<string,unknown>};}
        catch(e){return {ok:false,code:"tally_unexpected",summary:"Shop collection was not accepted",detail:e instanceof Error?e.message:"Invalid collection"};}
      }

      case "get_payments": {
        try {
          const receipts = parseTallyReceipts(body);
          return { ok: true, summary: `${receipts.length} receipt allocations staged for review`, data: { receipts } };
        } catch (e) {
          return { ok: false, code: "tally_unexpected", summary: "Receipt collection was not accepted", detail: e instanceof Error ? e.message : "Invalid collection" };
        }
      }
      case "health_check":
      case "connect": {
        const companies = readObjects(body, "COMPANY").map((c) => c.name).filter(Boolean);
        const names = companies.length ? companies : readAll(body, "NAME").map(decode).filter(Boolean);
        if (!names.length) {
          if (/TallyPrime Server is Running|<RESPONSE>/i.test(body)) {
            return { ok: false, summary: "TallyPrime is running but no company is open", code: "tally_no_company" };
          }
          return { ok: false, summary: "TallyPrime replied in an unexpected format", code: "tally_unexpected", detail: body.slice(0, 2000) };
        }
        const wanted = this.company;
        const expectedGuid = this.settings.config.expectedCompanyGuid || this.settings.config.companyGuid;
        const foundGuid = readObjects(body, "COMPANY").find(c => c.name === wanted)?.fields.GUID;
        if (wanted && expectedGuid && foundGuid !== expectedGuid) {
          return { ok: false, summary: "Tally company identity changed. Review this connection before synchronising.", code: "tally_company_mismatch" };
        }
        if (wanted && !names.some((n) => n.toLowerCase() === wanted.toLowerCase())) {
          return { ok: false, summary: `${wanted} is not open in TallyPrime`, code: "tally_company_closed", detail: `Open companies: ${names.join(", ")}` };
        }
        return wanted
          ? { ok: true, summary: `Connected to ${wanted}`, data: { companies: names }, connectionFacts: { company: wanted, companyGuid: readObjects(body, "COMPANY").find(c => c.name === wanted)?.fields.GUID ?? "" } }
          : { ok: true, summary: `${names.length} open companies discovered; choose one before exchanging records`, data: { companies: names } };
      }
      case "get_ledgers": {
        const ledgers = collectionObjects!.map((l) => ({ name: l.name, parent: l.fields.PARENT, sourceId: l.fields.GUID, sourceVersion: l.fields.ALTERID }));
        return { ok: true, summary: `${ledgers.length} ledgers read`, data: { ledgers } };
      }
      case "get_customers":
      case "get_suppliers": {
        const parties = collectionObjects!.map((l) => l.name);
        const identities = collectionObjects!.map((l) => ({ name: l.name, sourceId: l.fields.GUID, sourceVersion: l.fields.ALTERID, gstin: l.fields.PARTYGSTIN }));
        return { ok: true, summary: `${parties.length} ${operation === "get_customers" ? "customers" : "suppliers"} read`, data: { parties, identities } };
      }
      case "get_items":
      case "get_inventory": {
        const items = collectionObjects!.map((s) => ({ name: s.name, unit: s.fields.BASEUNITS, closing: s.fields.CLOSINGBALANCE, sourceId: s.fields.GUID, sourceVersion: s.fields.ALTERID }));
        return { ok: true, summary: `${items.length} items read`, data: { items } };
      }
      case "get_sale":
      case "get_purchase":
      case "get_voucher": {
        const matches = collectionObjects!.map((voucher) => ({
          remoteId: voucher.fields.REMOTEGUID || voucher.fields.REMOTEID || voucher.fields["@_REMOTEID"] || (tallyLocalIdFromRemoteId(voucher.fields.GUID || "") !== null ? voucher.fields.GUID : ""),
          guid: voucher.fields.GUID || "",
          masterId: voucher.fields.MASTERID || "",
          alterId: voucher.fields.ALTERID || "",
          number: voucher.fields.VOUCHERNUMBER || voucher.name,
          type: voucher.fields.VOUCHERTYPENAME || "",
          date: voucher.fields.DATE || "",
          party: voucher.fields.PARTYLEDGERNAME || "",
          amount: voucher.fields.AMOUNT || "",
          cancelled: voucher.fields.ISCANCELLED || "",
          ...(operation === "get_voucher" ? { native: voucher.node } : {}),
          ...(operation === "get_voucher" ? { inventory: voucherNodes(voucher.node,"ALLINVENTORYENTRIES.LIST").map(line=>({item:scalarText(line.STOCKITEMNAME)??null,quantity:scalarText(line.BILLEDQTY)??null,rate:scalarText(line.RATE)??null,amount:scalarText(line.AMOUNT)??null})),ledgers:(voucherNodes(voucher.node,"ALLLEDGERENTRIES.LIST").length ? voucherNodes(voucher.node,"ALLLEDGERENTRIES.LIST") : voucherNodes(voucher.node,"LEDGERENTRIES.LIST")).map(entry=>({name:scalarText(entry.LEDGERNAME)??null,amount:scalarText(entry.AMOUNT)??null,party:scalarText(entry.ISPARTYLEDGER)??null,bills:voucherNodes(entry,"BILLALLOCATIONS.LIST").map(bill=>({name:scalarText(bill.NAME)??null,type:scalarText(bill.BILLTYPE)??null,amount:scalarText(bill.AMOUNT)??null}))}))}:{}),
        }));
        return { ok: true, summary: `${matches.length} matching voucher${matches.length === 1 ? "" : "s"} read`, data: { matches, matchCount: matches.length } };
      }
      case "create_sale":
      case "create_purchase":
      case "create_return":
      case "create_settlement": {
        const parsed = parseImportResponse(body);
        if (parsed.created !== 1 || parsed.altered !== 0 || parsed.errors || parsed.exceptions || parsed.lineErrors.length) {
          const first = parsed.lineErrors[0] || "";
          return { ok: false, summary: "Tally did not create the voucher", code: first ? classifyTallyError(first) : "tally_rejected", detail: body.slice(0, 2000) };
        }
        return {
          ok: true,
          summary: parsed.lastVoucherId ? `Voucher ${parsed.lastVoucherId} created` : "Voucher created",
          data: { remoteId: parsed.lastVoucherId },
          connectionFacts: parsed.lastVoucherId ? { lastVoucher: parsed.lastVoucherId } : undefined,
        };
      }
      default:
        return { ok: true, summary: "Done" };
    }
  }
}
