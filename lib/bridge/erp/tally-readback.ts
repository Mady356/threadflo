import { isDeepStrictEqual } from "node:util";
import { expectedShopVoucher, voucherFacts } from "../shop-reconciliation";
import { nativeList } from "../shop-reconciliation";
import { XMLParser } from "fast-xml-parser";
import { scalarText } from "./xml";
/** The imported REMOTEID alone never proves a financial result. */
export function verifyTallyWrite(xml: string, match: Record<string, any>) {
  const expected = expectedShopVoucher(xml);
  if (
    !expected ||
    match.remoteId !== expected.remoteId ||
    !Array.isArray(match.ledgers) ||
    !Array.isArray(match.inventory)
  )
    throw Error(
      "Tally readback identity or complete financial facts are unavailable",
    );
  if (
    match.type !== expected.facts.kind ||
    match.date !== expected.facts.date ||
    match.party !== expected.facts.party ||
    match.cancelled === "Yes"
  )
    throw Error("Tally type, date or party differ from the saved write");
  const actual = voucherFacts(
    match.native && typeof match.native === "object"
      ? match.native
      : {
          VOUCHERTYPENAME: match.type,
          DATE: match.date,
          PARTYLEDGERNAME: match.party,
          ISCANCELLED: match.cancelled,
          "ALLINVENTORYENTRIES.LIST": match.inventory.map((l: any) => ({
            STOCKITEMNAME: l.item,
            BILLEDQTY: l.quantity,
            RATE: l.rate,
            AMOUNT: l.amount,
          })),
          "ALLLEDGERENTRIES.LIST": match.ledgers.map((l: any) => ({
            LEDGERNAME: l.name,
            AMOUNT: l.amount,
            "BILLALLOCATIONS.LIST": Array.isArray(l.bills)
              ? l.bills.map((b: any) => ({
                  NAME: b.name,
                  BILLTYPE: b.type,
                  AMOUNT: b.amount,
                }))
              : [],
          })),
        },
  );
  if (!isDeepStrictEqual(expected.facts, actual))
    throw Error(
      "Tally type, date, party, items, tax, ledgers or bill allocations differ from the saved write",
    );
  if (match.native) {
    const requested = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      parseAttributeValue: false,
      maxNestedTags: 64,
    }).parse(xml).ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE.VOUCHER;
    const original = nativeList(requested["ALLINVENTORYENTRIES.LIST"]),
      returned = nativeList(
        match.native["ALLINVENTORYENTRIES.LIST"] ??
          match.native["INVENTORYENTRIES.LIST"],
      );
    const unit = (value: unknown) =>
      (scalarText(value) || "")
        .replace(/^\s*-?[\d,.]+\s*/, "")
        .trim()
        .toLowerCase();
    const withHsn = original.some((l) => scalarText(l.GSTHSNNAME));
    const facts = (list: Record<string, unknown>[]) =>
      list
        .map((l) =>
          JSON.stringify([
            scalarText(l.STOCKITEMNAME),
            unit(l.BILLEDQTY),
            ...(withHsn
              ? [
                  scalarText(l.GSTHSNNAME) ||
                    scalarText(l.GSTOVRDHSNCODE) ||
                    scalarText(l.HSNCODE) ||
                    "",
                ]
              : []),
          ]),
        )
        .sort();
    const hasBatches = original.some(
      (l) => nativeList(l["BATCHALLOCATIONS.LIST"]).length,
    );
    if (hasBatches) {
      const batches = (list: Record<string, unknown>[]) =>
        list
          .map((l) =>
            JSON.stringify([
              scalarText(l.STOCKITEMNAME),
              nativeList(l["BATCHALLOCATIONS.LIST"])
                .map((b) => [
                  scalarText(b.GODOWNNAME),
                  scalarText(b.BATCHNAME),
                  scalarText(b.ACTUALQTY),
                  scalarText(b.BILLEDQTY),
                ])
                .sort(),
            ]),
          )
          .sort();
      if (!isDeepStrictEqual(batches(original), batches(returned)))
        throw Error("Tally batch or location differs from the saved write");
    }
    if (!isDeepStrictEqual(facts(original), facts(returned)))
      throw Error("Tally original unit or HSN differs from the saved write");
  }
  return { remoteId: expected.remoteId, facts: actual };
}
