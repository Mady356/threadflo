import { readAll, readTag } from "./tally";
import { createHash } from "node:crypto";
import { validateTallyXml } from "./xml";

/** Accounting evidence, not a second payment ledger. Application requires an
 * approved company/party/bill crosswalk and the canonical Sales command. */
export type TallyReceipt = {
  sourceId: string;
  remoteId?: string;
  voucherId: string;
  sourceVersion: string;
  date: string;
  party: string;
  billReference: string;
  amount: number;
  cancelled: boolean;
  paymentLedger?: string;
};

export function parseTallyReceipts(xml: string): TallyReceipt[] {
  validateTallyXml(xml);
  if (xml.length > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsafe or oversized Tally response");
  if (!/<ENVELOPE[\s>]/i.test(xml) || !/<\/ENVELOPE\s*>/i.test(xml)) throw new Error("Incomplete Tally collection");
  const receipts: TallyReceipt[] = [];
  for (const voucher of readAll(xml, "VOUCHER")) {
    if (readTag(voucher, "VOUCHERTYPENAME") !== "Receipt") continue;
    const guid = readTag(voucher, "GUID");
    const version = readTag(voucher, "ALTERID");
    if (!guid || !version || !/^\d+$/.test(version)) throw new Error("Receipt lacks stable GUID/ALTERID");
    const date = readTag(voucher, "DATE") ?? "";
    const cancelled=readTag(voucher,"ISCANCELLED")==="Yes";
    if(cancelled){receipts.push({sourceId:`${guid}:cancelled`,voucherId:guid,sourceVersion:version,date:/^\d{8}$/.test(date)?`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6)}`:"",party:readTag(voucher,"PARTYLEDGERNAME")||"",billReference:"",amount:0,cancelled:true});continue;}
    if (!/^\d{8}$/.test(date)) throw new Error("Invalid receipt date");
    const allEntries = readAll(voucher, "ALLLEDGERENTRIES.LIST");
    const entries = allEntries.length ? allEntries : readAll(voucher, "LEDGERENTRIES.LIST");
    const paymentEntries = entries.filter(e => !readAll(e, "BILLALLOCATIONS.LIST").some(b => !!readTag(b, "NAME") && !!readTag(b, "BILLTYPE")) && /^-\d+(?:\.\d{1,2})?$/.test(readTag(e, "AMOUNT") || ""));
    const paymentLedger = paymentEntries.length === 1 ? readTag(paymentEntries[0], "LEDGERNAME") || undefined : undefined;
    const seen = new Set<string>();
    for (const entry of entries) {
      for (const bill of readAll(entry, "BILLALLOCATIONS.LIST")) {
        if (readTag(bill, "BILLTYPE") !== "Agst Ref") continue;
        const rawAmount = readTag(bill, "AMOUNT") ?? "";
        // No currency stripping or absolute-value guessing: credits allocated
        // to debtors must be positive decimal amounts in the supported flow.
        if (!/^\d+(?:\.\d{1,2})?$/.test(rawAmount) || Number(rawAmount) <= 0) throw new Error("Unsupported receipt allocation amount");
        const party = readTag(entry, "LEDGERNAME"), reference = readTag(bill, "NAME");
        if (!party || !reference) throw new Error("Receipt allocation lacks party or bill reference");
        const sourceId = `${guid}:${createHash("sha256").update(JSON.stringify([party, reference])).digest("hex")}`;
        if (seen.has(sourceId)) throw new Error("Repeated allocation needs manual review");
        seen.add(sourceId);
        receipts.push({ ...(readTag(voucher,"REMOTEGUID") ? {remoteId:readTag(voucher,"REMOTEGUID")!} : {}), sourceId, voucherId: guid, sourceVersion: version, date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`, party, billReference: reference, amount: Number(rawAmount), cancelled: readTag(voucher, "ISCANCELLED") === "Yes", ...(paymentLedger ? { paymentLedger } : {}) });
      }
    }
  }
  return receipts;
}
