import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { scalarText, validateTallyXml } from "./xml";
import type { ConnectorPlan } from "./connector";
import type { ErpConnectionRow } from "../types";

// Raw native methods are retained as evidence: absent methods remain absent,
// rather than manufacturing a GST rate, balance, address or stock allocation.
export const shopDatasets = {
  company: {
    type: "Company",
    tag: "COMPANY",
    label: "Company and tax registrations",
  },
  groups: { type: "Group", tag: "GROUP", label: "Ledger groups" },
  ledgers: {
    type: "Ledger",
    tag: "LEDGER",
    label: "Parties, accounts and balances",
  },
  items: {
    type: "StockItem",
    tag: "STOCKITEM",
    label: "Items, tax, units and stock totals",
  },
  godowns: { type: "Godown", tag: "GODOWN", label: "Stock locations" },
  units: { type: "Unit", tag: "UNIT", label: "Units and conversions" },
  stock_groups: {
    type: "StockGroup",
    tag: "STOCKGROUP",
    label: "Stock groups",
  },
  stock_categories: {
    type: "StockCategory",
    tag: "STOCKCATEGORY",
    label: "Stock categories",
  },
  voucher_types: {
    type: "VoucherType",
    tag: "VOUCHERTYPE",
    label: "Voucher types",
  },
  cost_centres: {
    type: "CostCentre",
    tag: "COSTCENTRE",
    label: "Cost centres",
  },
  vouchers: {
    type: "Voucher",
    tag: "VOUCHER",
    label: "Accounting and inventory history",
  },
  bills: { type: "Bill", tag: "BILL", label: "Bill-wise outstanding balances" },
  batches: {
    type: "Batch",
    tag: "BATCH",
    label: "Item batches and godown balances",
  },
} as const;
export type ShopDataset = keyof typeof shopDatasets;
export type ShopQuery = {
  dataset: ShopDataset;
  mode: "summary" | "page";
  from: number;
  to: number;
  asOf: string;
  fromDate?: string;
  parent?: string;
  parentId?: string;
};
export type ShopRecord = {
  sourceId: string;
  version: string;
  masterId: number;
  name: string;
  data: Record<string, unknown>;
};
export type ShopReply = {
  tag: string;
  records: ShopRecord[];
  summary?: { count: number; maxId: number; versionTotal: string };
};
export const shopHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const x = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
export function isShopDate(date: string) {
  return (
    date >= "0001-01-01" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  );
}
export function shopRequest(
  q: ShopQuery,
  company: string,
  companyGuid?: string,
) {
  const d = shopDatasets[q.dataset];
  if (
    !d ||
    !isShopDate(q.asOf) ||
    (q.fromDate !== undefined &&
      (q.dataset !== "vouchers" ||
        !isShopDate(q.fromDate) ||
        q.fromDate > q.asOf)) ||
    !Number.isSafeInteger(q.from) ||
    !Number.isSafeInteger(q.to) ||
    q.from < 0 ||
    q.to < q.from
  )
    throw Error("Invalid shop read range");
  if (
    (q.dataset === "bills" || q.dataset === "batches") &&
    (!q.parent || !q.parentId || !/^[A-Za-z0-9-]{1,100}$/.test(q.parentId))
  )
    throw Error("A source parent with a stable GUID is required");
  const companyFilter =
    q.dataset === "company" && companyGuid
      ? "<FILTERS>BridgeShopCompany</FILTERS>"
      : "";
  const range = q.to > 0 ? `<FILTERS>BridgeShopRange</FILTERS>` : "";
  const period = q.fromDate ? "<FILTERS>BridgeShopPeriod</FILTERS>" : "";
  const methods: Partial<Record<ShopDataset, string>> = {
    company:
      "NAME,GUID,MASTERID,ALTERID,MAILINGNAME,ADDRESS.*,STATENAME,COUNTRYNAME,PINCODE,PHONENUMBER,EMAIL,GSTREGISTRATIONNUMBER,INCOMETAXNUMBER,STARTINGFROM,BOOKSFROM,GSTREGISTRATIONDETAILS.*",
    ledgers:
      "*,NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE,ADDRESS.*,GSTREGDETAILS.*,BILLALLOCATIONS.*",
    items:
      "*,NAME,PARENT,BASEUNITS,ADDITIONALUNITS,CONVERSION,OPENINGBALANCE,CLOSINGBALANCE,OPENINGVALUE,CLOSINGVALUE,OPENINGRATE,CLOSINGRATE,GSTDETAILS.*,HSNDETAILS.*,STANDARDPRICELIST.*,STANDARDCOSTLIST.*",
    bills: "*,NAME,PARENT,BILLDATE,OPENINGBALANCE,CLOSINGBALANCE,FINALDUEDATE",
    batches:
      "*,NAME,PARENT,STOCKITEMNAME,GODOWNNAME,BATCHNAME,OPENINGBALANCE,CLOSINGBALANCE,OPENINGVALUE,CLOSINGVALUE",
    vouchers:
      "*,DATE,VOUCHERTYPENAME,PERSISTEDVIEW,PARTYLEDGERNAME,ISCANCELLED,ISOPTIONAL,AMOUNT,REMOTEGUID,REFERENCE,REFERENCEDATE,ALLLEDGERENTRIES.*,ALLINVENTORYENTRIES.*,LEDGERENTRIES.*,INVENTORYENTRIES.*,ALLINVENTORYENTRIES.BATCHALLOCATIONS.*,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.*,ALLINVENTORYENTRIES.ORDERALLOCATIONS.*,ALLLEDGERENTRIES.BILLALLOCATIONS.*,INVENTORYENTRIESIN.*,INVENTORYENTRIESOUT.*",
  };
  // Never interpolate a shop/party/item name into a TDL expression. Resolve
  // its literal name by the previously read GUID inside the pinned company.
  const parentLookup = q.parentId
    ? `<COLLECTION NAME="BridgeShopParent"><TYPE>${q.dataset === "bills" ? "Ledger" : "StockItem"}</TYPE><FETCH>NAME,GUID</FETCH><SEARCHKEY>$GUID</SEARCHKEY><FILTERS>BridgeShopParentGUID</FILTERS></COLLECTION><SYSTEM TYPE="Formulae" NAME="BridgeShopParentGUID">$GUID = &quot;${x(q.parentId)}&quot;</SYSTEM>`
    : "";
  const base = `<COLLECTION NAME="BridgeShopSource"><TYPE>${d.type}</TYPE>${q.parentId ? `<CHILDOF>$$CollectionFieldByKey:$Name:&quot;${x(q.parentId)}&quot;:BridgeShopParent</CHILDOF>` : ""}<FETCH>${q.mode === "summary" ? (q.fromDate ? "GUID,MASTERID,ALTERID,DATE" : "GUID,MASTERID,ALTERID") : `GUID,MASTERID,ALTERID,${methods[q.dataset] || "*"}`}</FETCH>${range}${companyFilter}${period}</COLLECTION>`;
  const summary =
    q.mode === "summary"
      ? `<COLLECTION NAME="BridgeShopSummary"><SOURCECOLLECTION>BridgeShopSource</SOURCECOLLECTION><BY>Bucket : "shop"</BY><AGGRCOMPUTE>RowCount : Sum : 1</AGGRCOMPUTE><AGGRCOMPUTE>LastID : Max : $MasterID</AGGRCOMPUTE><AGGRCOMPUTE>VersionTotal : Sum : $AlterID</AGGRCOMPUTE></COLLECTION>`
      : "";
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${q.mode === "summary" ? "BridgeShopSummary" : "BridgeShopSource"}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${x(company)}</SVCURRENTCOMPANY><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVFROMDATE TYPE="Date">${q.fromDate?.replace(/-/g, "") || "19000101"}</SVFROMDATE><SVTODATE TYPE="Date">${q.asOf.replace(/-/g, "")}</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE>${parentLookup}${base}${summary}${period ? '<SYSTEM TYPE="Formulae" NAME="BridgeShopPeriod">$Date &gt;= ##SVFromDate AND $Date &lt;= ##SVToDate</SYSTEM>' : ""}${companyFilter ? `<SYSTEM TYPE="Formulae" NAME="BridgeShopCompany">$GUID = &quot;${x(companyGuid)}&quot;</SYSTEM>` : ""}${range ? `<SYSTEM TYPE="Formulae" NAME="BridgeShopRange">${q.from > 0 ? `$MasterID &gt; ${q.from} AND ` : ""}$MasterID &lt;= ${q.to}</SYSTEM>` : ""}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
export function shopPlan(c: Pick<ErpConnectionRow, "provider" | "config">, q: ShopQuery): ConnectorPlan {
  const company = String(c.config.company || ""),
    guid = String(c.config.companyGuid || "");
  if (
    c.provider !== "tally" ||
    !company ||
    !/^[A-Za-z0-9-]{1,100}$/.test(guid) ||
    (c.config.expectedCompanyGuid && c.config.expectedCompanyGuid !== guid)
  )
    throw Error("A verified Tally company is required");
  return {
    operation: "get_shop_data",
    category: "erp",
    direction: "pull",
    idempotent: true,
    title: `Read shop: ${shopDatasets[q.dataset].label}`,
    instruction: {
      transport: "local_http",
      host: String(c.config.host || "127.0.0.1"),
      port: Number(c.config.port || 9000),
      method: "POST",
      path: "/",
      contentType: "text/xml; charset=utf-8",
      body: shopRequest(q, company, guid),
      timeoutMs: 60000,
      expectedCompany: company,
      expectedCompanyGuid: guid,
    },
  };
}
export function parseShopReply(xml: string): ShopReply {
  validateTallyXml(xml);
  const root = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    parseAttributeValue: false,
    maxNestedTags: 64,
  }).parse(xml).ENVELOPE;
  const c = root?.BODY?.DATA?.COLLECTION;
  if (
    !root ||
    scalarText(root.HEADER?.STATUS) === "0" ||
    c === undefined ||
    /<LINEERROR[> ]/i.test(xml)
  )
    throw Error("Tally did not return a complete shop collection");
  if (c === "") return { tag: "", records: [] };
  if (!c || typeof c !== "object" || Array.isArray(c))
    throw Error("Invalid shop collection");
  const keys = Object.keys(c).filter((k) => !k.startsWith("@_"));
  if (!keys.length) return { tag: "", records: [] };
  if (keys.length !== 1) throw Error("Mixed shop collection types");
  const tag = keys[0],
    rows = Array.isArray(c[tag]) ? c[tag] : [c[tag]];
  if (rows.length > 10000) throw Error("Shop page exceeds limit");
  if (
    tag === "BRIDGESHOPSUMMARY" ||
    (tag === "OBJECT" &&
      rows.length === 1 &&
      scalarText(rows[0]?.BUCKET) === "shop")
  ) {
    if (rows.length !== 1) throw Error("Ambiguous shop summary");
    const n = (k: string) => {
      const raw = scalarText(rows[0][k]);
      if (raw === undefined) throw Error("Missing shop summary method");
      const v = Number(raw || 0);
      if (!Number.isSafeInteger(v) || (k !== "LASTID" && v < 0))
        throw Error("Invalid shop count");
      return v;
    };
    return {
      tag: "BRIDGESHOPSUMMARY",
      records: [],
      summary: {
        count: n("ROWCOUNT"),
        maxId: Math.max(0, n("LASTID")),
        versionTotal: String(n("VERSIONTOTAL")),
      },
    };
  }
  const seen = new Set<string>();
  const records = rows.map((data: Record<string, unknown>) => {
    if (!data || typeof data !== "object")
      throw Error("Invalid shop source object");
    const name =
      scalarText(data["@_NAME"]) ||
      scalarText(data.NAME) ||
      scalarText(data.VOUCHERNUMBER) ||
      scalarText(data.GUID);
    if (!name || name.length > 1000)
      throw Error("Shop source lacks a bounded name");
    const masterId = Number(scalarText(data.MASTERID) || 0);
    if (!Number.isSafeInteger(masterId)) throw Error("Invalid source MasterID");
    const sourceId =
      scalarText(data.GUID) ||
      `${tag}:${masterId || shopHash([name, scalarText(data.PARENT), scalarText(data.BILLDATE), scalarText(data.GODOWNNAME), scalarText(data.BATCHNAME)])}`;
    if (sourceId.length > 1000)
      throw Error("Source identity exceeds its bounded size");
    if (seen.has(sourceId)) throw Error("Duplicate shop source identity");
    seen.add(sourceId);
    const version = scalarText(data.ALTERID) || shopHash(data);
    return { sourceId, version, masterId, name, data };
  });
  return { tag, records };
}
export function validateShopPage(q: ShopQuery, reply: ShopReply) {
  if (q.mode === "summary") {
    if (
      reply.records.length ||
      (reply.tag && reply.tag !== "BRIDGESHOPSUMMARY")
    )
      throw Error("Expected shop summary");
    return reply.summary || { count: 0, maxId: 0, versionTotal: "0" };
  }
  if (reply.summary || (reply.tag && reply.tag !== shopDatasets[q.dataset].tag))
    throw Error("Unexpected shop source type");
  for (const r of reply.records) {
    if (q.fromDate) {
      const raw = scalarText(r.data.DATE) || "";
      const date = raw.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
      if (!isShopDate(date) || date < q.fromDate || date > q.asOf)
        throw Error("Voucher escaped the requested historical date range");
    }
    if (q.to > 0 && ((q.from > 0 && r.masterId <= q.from) || r.masterId > q.to))
      throw Error("Source escaped page range");
  }
  return reply.records.map((r) => ({
    ...r,
    sourceId: q.parentId ? `${q.parentId}:${r.sourceId}` : r.sourceId,
  }));
}
