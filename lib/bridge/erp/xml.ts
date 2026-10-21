import { XMLParser, XMLValidator } from "fast-xml-parser";

/** Untrusted local ERP input: bounded, structurally validated, no DTD/entity
 * declarations, no external resolution, and no permissive partial parsing. */
export function validateTallyXml(xml: string) {
  if (Buffer.byteLength(xml, "utf8") > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsafe or oversized Tally response");
  if (XMLValidator.validate(xml) !== true) throw new Error("Incomplete or malformed Tally XML");
}

export function tallyCollectionObjects(xml: string, objectTag: "LEDGER" | "STOCKITEM" | "VOUCHER") {
  validateTallyXml(xml);
  const parsed = new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false, maxNestedTags: 64 }).parse(xml);
  const envelope = parsed.ENVELOPE;
  const collection = envelope?.BODY?.DATA?.COLLECTION;
  if (!envelope || envelope.HEADER?.STATUS === "0" || collection === undefined) throw new Error("Expected a complete Tally collection, not a service/status page");
  if (collection === "") return [];
  if (!collection || typeof collection !== "object" || Array.isArray(collection)) throw new Error("Invalid Tally collection shape");
  const raw = collection[objectTag];
  if (raw === undefined) {
    // Attributes on a truly empty collection are fine; an unexpected object
    // type must not certify an empty catalogue.
    if (Object.keys(collection).some(k => !k.startsWith("@_"))) throw new Error("Unexpected objects in Tally collection");
    return [];
  }
  const objects = Array.isArray(raw) ? raw : [raw];
  if (objects.length > 10000) throw new Error("Tally collection exceeds review limit");
  return objects.map((o: Record<string, unknown>) => {
    if (!o || typeof o !== "object") throw new Error("Invalid Tally source object");
    const name = o["@_NAME"] ?? o.NAME ?? o.VOUCHERNUMBER ?? o.GUID ?? o["@_REMOTEID"];
    if (typeof name !== "string" || !name) throw new Error("Tally source lacks a name");
    const fields = Object.fromEntries(Object.entries(o).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return { name, fields };
  });
}
