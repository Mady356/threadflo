import { XMLParser } from "fast-xml-parser";
import { validateTallyXml } from "./erp/xml";
import { scalarText } from "./erp/xml";
import { shopHash, type ShopDataset, type ShopRecord } from "./erp/tally-shop";
export type ShopRow = ShopRecord & { dataset: ShopDataset };
export function nativeList(value: unknown): Record<string, unknown>[] {
  return value && typeof value === "object"
    ? ((Array.isArray(value) ? value : [value]) as Record<string, unknown>[])
    : [];
}
export function nativeNumber(value: unknown): number | null {
  const text = scalarText(value);
  if (!text) return null;
  const m = text.replace(/,/g, "").match(/^\s*(-?\d+(?:\.\d+)?)(?:\s|\/|$)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}
/** A credit is not an amount still owed. Normalize using the original native party sign. */
export function tallyBillPosition(original:Record<string,unknown>,closing:unknown) {
 const party=scalarText(original.PARTYLEDGERNAME),entries=nativeList(original['ALLLEDGERENTRIES.LIST']??original['LEDGERENTRIES.LIST']).filter(l=>scalarText(l.LEDGERNAME)===party);
 const source=entries.length===1?nativeNumber(entries[0].AMOUNT):null,balance=nativeNumber(closing);
 if(source===null||source===0||balance===null)throw Error('The original signed bill balance is unavailable');
 const amount=Math.round(balance*Math.sign(source)*100);
 return{dueMinor:Math.max(0,amount),creditMinor:Math.max(0,-amount)};
}
export function ledgerRole(
  parent: string,
  groups: Map<string, string>,
): "customer" | "supplier" | "bank" | "cash" | "account" {
  const seen = new Set<string>();
  let next = parent;
  while (next && !seen.has(next)) {
    seen.add(next);
    if (next === "Sundry Debtors") return "customer";
    if (next === "Sundry Creditors") return "supplier";
    if (next === "Bank Accounts" || next === "Bank OD A/c") return "bank";
    if (next === "Cash-in-Hand") return "cash";
    next = groups.get(next) || "";
  }
  return "account";
}
export function shopProfile(row: ShopRow, roles?: Map<string, string>) {
  const d = row.data,
    field = (k: string) => scalarText(d[k]) || null;
  return {
    sourceId: row.sourceId,
    name: row.name,
    kind:
      row.dataset === "ledgers"
        ? roles?.get(row.name) || "account"
        : row.dataset,
    parent: field("PARENT"),
    gstin: field("PARTYGSTIN") || field("GSTREGISTRATIONNUMBER"),
    phone: field("LEDGERMOBILE") || field("LEDGERPHONE"),
    email: field("EMAIL"),
    address: nativeList(d["ADDRESS.LIST"]).flatMap((v) => {
      const a = v.ADDRESS;
      return Array.isArray(a)
        ? a.map(scalarText).filter(Boolean)
        : [scalarText(a)].filter(Boolean);
    }),
    state: field("LEDSTATENAME") || field("STATENAME"),
    country: field("COUNTRYNAME"),
    pincode: field("PINCODE"),
    unit: field("BASEUNITS"),
    alternateUnit: field("ADDITIONALUNITS"),
    conversion: field("CONVERSION"),
    opening: field("OPENINGBALANCE"),
    closing: field("CLOSINGBALANCE"),
    openingValue: field("OPENINGVALUE"),
    closingValue: field("CLOSINGVALUE"),
    hsn: field("HSNCODE"),
    gstDetails: d["GSTDETAILS.LIST"] ?? null,
    hsnDetails: d["HSNDETAILS.LIST"] ?? null,
    date: field("DATE") || field("BILLDATE"),
    voucherType: field("VOUCHERTYPENAME"),
    party: field("PARTYLEDGERNAME") || field("PARENT"),
    remoteId: field("REMOTEGUID") || field("@_REMOTEID"),
    cancelled: field("ISCANCELLED"),
    optional: field("ISOPTIONAL"),
    inventory:
      d["ALLINVENTORYENTRIES.LIST"] ?? d["INVENTORYENTRIES.LIST"] ?? null,
    ledgerEntries:
      d["ALLLEDGERENTRIES.LIST"] ?? d["LEDGERENTRIES.LIST"] ?? null,
    // The complete native object remains available for tax details, bank/bill/
    // batch/cost-centre allocations and supported company-specific fields.
    native: d,
  };
}
export function voucherFacts(d: Record<string, unknown>) {
  const text = (v: unknown) => scalarText(v) || "";
  const cents = (v: unknown) => {
    const n = nativeNumber(v);
    return n === null ? null : Math.round(n * 100);
  };
  const entries = (full: string, fallback: string) =>
    nativeList(d[full]).length ? nativeList(d[full]) : nativeList(d[fallback]);
  const inventory = entries("ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST")
    .map((l) => ({
      item: text(l.STOCKITEMNAME),
      qty: nativeNumber(l.BILLEDQTY),
      rate: cents(l.RATE),
      amount: cents(l.AMOUNT),
    }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const ledgerFact = (l: Record<string, unknown>) => ({
    name: text(l.LEDGERNAME),
    amount: cents(l.AMOUNT),
    bills: nativeList(l["BILLALLOCATIONS.LIST"])
      .filter((b) => text(b.NAME) && text(b.BILLTYPE))
      .map((b) => ({ name: text(b.NAME), type: text(b.BILLTYPE), amount: cents(b.AMOUNT) }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  });
  const complete = nativeList(d["ALLLEDGERENTRIES.LIST"]);
  // Tally exports the complete GL list. Our invoice request instead stores
  // sales/purchase postings under each inventory line. Compare the same GL
  // facts once, including the summed inventory accounting allocations.
  const inventoryLedgers = new Map<string, ReturnType<typeof ledgerFact>>();
  if (!complete.length) {
    for (const line of entries("ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST"))
      for (const allocation of nativeList(line["ACCOUNTINGALLOCATIONS.LIST"])) {
        const fact = ledgerFact(allocation), key = JSON.stringify([fact.name, fact.bills]);
        const prior = inventoryLedgers.get(key);
        if (prior) prior.amount = prior.amount === null || fact.amount === null ? null : prior.amount + fact.amount;
        else inventoryLedgers.set(key, fact);
      }
  }
  const ledgers = [
    ...entries("ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST").map(ledgerFact),
    ...inventoryLedgers.values(),
  ].filter((l) => l.amount !== 0)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    kind: text(d.VOUCHERTYPENAME),
    date: text(d.DATE),
    party: text(d.PARTYLEDGERNAME),
    cancelled: text(d.ISCANCELLED) === "Yes",
    optional: text(d.ISOPTIONAL) === "Yes",
    inventory,
    ledgers,
  };
}
export function expectedShopVoucher(xml: string) {
  validateTallyXml(xml);
  const p = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    parseAttributeValue: false,
    maxNestedTags: 64,
  }).parse(xml);
  const v = p.ENVELOPE?.BODY?.IMPORTDATA?.REQUESTDATA?.TALLYMESSAGE?.VOUCHER;
  if (!v || Array.isArray(v)) return null;
  const remoteId = scalarText(v["@_REMOTEID"]),
    facts = voucherFacts(v);
  const totals = facts.ledgers.map((l) => Math.abs(l.amount ?? 0));
  return remoteId
    ? { remoteId, kind: facts.kind, total: Math.max(0, ...totals) / 100, facts }
    : null;
}
export function reconcileShop(
  rows: ShopRow[],
  known: {
    remoteId: string;
    kind: string;
    total: number;
    facts?: ReturnType<typeof voucherFacts>;
  }[] = [],
  canonicalStock: {
    sourceId: string;
    canonicalId: string;
    quantity: number;
  }[] = [],
) {
  const groups = new Map(
    rows
      .filter((r) => r.dataset === "groups")
      .map((r) => [r.name, scalarText(r.data.PARENT) || ""]),
  );
  const roles = new Map(
    rows
      .filter((r) => r.dataset === "ledgers")
      .map((r) => [
        r.name,
        ledgerRole(scalarText(r.data.PARENT) || "", groups),
      ]),
  );
  const counts = Object.fromEntries(
    [...new Set(rows.map((r) => r.dataset))]
      .sort()
      .map((k) => [k, rows.filter((r) => r.dataset === k).length]),
  );
  const issues: {
    code: string;
    sourceId: string;
    message: string;
    blocking: boolean;
  }[] = [];
  const seenRemote = new Map<string, ShopRow[]>();
  for (const r of rows.filter((r) => r.dataset === "vouchers")) {
    const remote =
      scalarText(r.data.REMOTEGUID) ||
      scalarText(r.data["@_REMOTEID"]) ||
      (scalarText(r.data.GUID)?.startsWith("threadflo-")
        ? scalarText(r.data.GUID)
        : undefined);
    if (remote) seenRemote.set(remote, [...(seenRemote.get(remote) || []), r]);
  }
  const links = known.map((k) => {
    const matches = seenRemote.get(k.remoteId) || [];
    let state = "missing";
    if (matches.length === 1) {
      const r = matches[0],
        amount = nativeNumber(r.data.AMOUNT);
      state =
        scalarText(r.data.VOUCHERTYPENAME) !== k.kind ||
        scalarText(r.data.ISCANCELLED) === "Yes" ||
        amount === null ||
        Math.abs(Math.abs(amount) - k.total) > 0.005 ||
        (k.facts && shopHash(voucherFacts(r.data)) !== shopHash(k.facts))
          ? "conflict"
          : "linked";
    } else if (matches.length > 1) state = "duplicate";
    if (state !== "linked")
      issues.push({
        code: `voucher_${state}`,
        sourceId: k.remoteId,
        message: `${k.kind}: ${state} original Threadflo voucher`,
        blocking: true,
      });
    return {
      remoteId: k.remoteId,
      kind: k.kind,
      total: k.total,
      state,
      matches: matches.length,
    };
  });
  const parties = rows.filter(
    (r) =>
      r.dataset === "ledgers" &&
      ["customer", "supplier"].includes(roles.get(r.name) || ""),
  );
  const balances = parties.map((r) => {
    const closing = nativeNumber(r.data.CLOSINGBALANCE);
    const bills = rows.filter(
      (b) => b.dataset === "bills" && b.sourceId.startsWith(r.sourceId + ":"),
    );
    const billTotal = bills.reduce(
      (n, b) => n + (nativeNumber(b.data.CLOSINGBALANCE) || 0),
      0,
    );
    if (closing === null)
      issues.push({
        code: "balance_unavailable",
        sourceId: r.sourceId,
        message: `${r.name}: closing balance unavailable`,
        blocking: true,
      });
    if (closing !== null && Math.abs(closing - billTotal) > 0.005)
      issues.push({
        code: "on_account_balance",
        sourceId: r.sourceId,
        message: `${r.name}: ledger balance includes an on-account or unallocated amount; review before cutover`,
        blocking: false,
      });
    return {
      sourceId: r.sourceId,
      name: r.name,
      kind: roles.get(r.name),
      closing,
      billTotal,
      onAccount:
        closing === null ? null : Math.round((closing - billTotal) * 100) / 100,
      bills: bills.length,
    };
  });
  const inventory = rows
    .filter((r) => r.dataset === "items")
    .map((r) => ({
      sourceId: r.sourceId,
      name: r.name,
      unit: scalarText(r.data.BASEUNITS) || null,
      closing: nativeNumber(r.data.CLOSINGBALANCE),
      rawClosing: scalarText(r.data.CLOSINGBALANCE) || null,
      threadfloStock:
        canonicalStock.find((s) => s.sourceId === r.sourceId)?.quantity ?? null,
      canonicalId:
        canonicalStock.find((s) => s.sourceId === r.sourceId)?.canonicalId ??
        null,
      difference:
        canonicalStock.some((s) => s.sourceId === r.sourceId) &&
        nativeNumber(r.data.CLOSINGBALANCE) !== null
          ? Number(nativeNumber(r.data.CLOSINGBALANCE)) -
            canonicalStock.find((s) => s.sourceId === r.sourceId)!.quantity
          : null,
      batches: rows.filter(
        (b) =>
          b.dataset === "batches" && b.sourceId.startsWith(r.sourceId + ":"),
      ).length,
    }));
  for (const item of inventory)
    if (item.difference !== null && Math.abs(item.difference) > 0.00001)
      issues.push({
        code: "opening_stock_difference",
        sourceId: item.sourceId,
        message: `${item.name}: Tally and current Threadflo stock differ by ${item.difference}. Review the opening difference before operational cutover.`,
        blocking: false,
      });
  const body = {
    counts,
    balances,
    inventory,
    links,
    issues,
    blocking: issues.filter((i) => i.blocking).length,
  };
  return { ...body, hash: shopHash(body) };
}
