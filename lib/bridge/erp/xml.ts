import { XMLParser, XMLValidator } from "fast-xml-parser";

// Tally annotates scalar elements with TYPE, e.g. <ALTERID TYPE="Number">.
// Keep their text as strings (including leading zeroes), but never flatten a
// nested list/object or repeated element into an identity or voucher field.
export function scalarText(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const node = value as Record<string, unknown>;
  if (Object.keys(node).some(key => key !== "#text" && !key.startsWith("@_"))) return undefined;
  return typeof node["#text"] === "string" ? node["#text"].trim() : undefined;
}

export const MAX_TALLY_XML_BYTES = 2_000_000;

/** Untrusted local ERP input: bounded, structurally validated, no DTD/entity
 * declarations, no external resolution, and no permissive partial parsing. */
export function validateTallyXml(xml: string) {
  if (Buffer.byteLength(xml, "utf8") > MAX_TALLY_XML_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsafe or oversized Tally response");
  if (XMLValidator.validate(xml) !== true) throw new Error("Incomplete or malformed Tally XML");
}

export function tallyCollectionObjects(xml: string, objectTag: "LEDGER" | "STOCKITEM" | "VOUCHER") {
  validateTallyXml(xml);
  const parsed = new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false, maxNestedTags: 64 }).parse(xml);
  const envelope = parsed.ENVELOPE;
  const collection = envelope?.BODY?.DATA?.COLLECTION;
  if (!envelope || scalarText(envelope.HEADER?.STATUS) === "0" || collection === undefined) throw new Error("Expected a complete Tally collection, not a service/status page");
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
    const name = scalarText(o["@_NAME"]) ?? scalarText(o.NAME) ?? scalarText(o.VOUCHERNUMBER) ?? scalarText(o.GUID) ?? scalarText(o["@_REMOTEID"]);
    if (typeof name !== "string" || !name) throw new Error("Tally source lacks a name");
    const fields = Object.fromEntries(Object.entries(o).map(([key, value]) => [key, scalarText(value)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== undefined));
    return { name, fields, node: o };
  });
}

