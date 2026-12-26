import { getSupplierMasterCode } from "@/lib/business-product-codes";
import { gstinState } from "@/lib/tax/gst";
import { validateContactGst } from "@/lib/threadflo/contact-gst";
import { customerFields, customerUUID } from "@/lib/threadflo/customer-master";
import { csvRecords, readCorrectionCell } from "@/lib/threadflo/csv";
import { correctionColumns, masterLists, maxCsvRows, type MasterKind } from "@/lib/threadflo/master-csv";

const normalized = (value: string) => value.trim().toLowerCase();

function retailPrice(value: string) {
  if (!value) return null;
  const amount = value.replace(/^(?:₹\s*|INR\s+)/i, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(amount)) {
    throw new Error("Enter a non-negative INR price with up to two decimal places.");
  }
  const result = Number(amount.replaceAll(",", ""));
  if (result > 100_000_000) throw new Error("Price exceeds ₹10,00,00,000.");
  return result;
}

function prepare(kind: MasterKind, fields: Record<string, string>) {
  function field(key: string, max: number, multiline = false) {
    const value = fields[key] || "";
    const controls = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
    if (value.length > max || controls.test(value)) throw new Error("Check " + key + " (up to " + max + " characters).");
    return value;
  }
  const name = field("name", kind === "items" ? 240 : 150, true);
  if (!name) throw new Error("Name is required.");
  if (kind === "items") {
    const code = field("code", 160), parentCode = field("parent code", 160), hsn = field("hsn", 8);
    const colour = field("colour", 80), size = field("size", 80);
    if (customerUUID.test(code) || customerUUID.test(parentCode)) throw new Error("Use a business item code.");
    if (hsn && !/^\d{4}(?:\d{2}){0,2}$/.test(hsn)) throw new Error("HSN must contain four, six or eight digits.");
    if (parentCode && !colour && !size) throw new Error("Enter a colour or size for a variant.");
    const supplierName = field("supplier name", 150, true);
    const supplierGstin = field("supplier gstin", 15).toUpperCase();
    const article = field("supplier article code", 160);
    if ((supplierName || supplierGstin || article) && (parentCode || !article || !(supplierName || supplierGstin))) {
      throw new Error("Link a supplier article only on a design, with a saved supplier name or GSTIN and an article code.");
    }
    if (supplierGstin && !gstinState(supplierGstin)) throw new Error("Check the supplier GSTIN.");
    return {
      title: name, code, parentCode, hsn, colour, size, article, supplierName, supplierGstin,
      fabric: field("fabric", 120),
      category: field("category", 80) || "Uncategorised", unit: field("unit", 20) || "pcs",
      price: retailPrice(field("price", 32)),
    };
  }
  const phone = field("phone", 40), gstin = field("gstin", 15).toUpperCase();
  const state = field("state", 2) || gstinState(gstin) || "";
  const city = field("city", 500, true), notes = field("notes", kind === "customer" ? 500 : 2000, true);
  if (kind === "customer") {
    const sourceType = normalized(field("type", 20));
    const type = { retail: "Retail", wholesale: "Wholesale" }[sourceType];
    if (sourceType && !type) throw new Error("Choose Retail or Wholesale for Type.");
    return customerFields({ name, phone, gstin, state, address: city, contactNote: notes, type });
  }
  if (phone && (!/^[+\d ()-]{7,40}$/.test(phone) || phone.replace(/\D/g, "").length < 7)) {
    throw new Error("Enter a valid supplier phone number or leave it blank.");
  }
  const gstRegistration = gstin ? "Registered" : "Not set";
  const gstError = validateContactGst(gstRegistration, gstin, state);
  if (gstError) throw new Error(gstError);
  return {
    name, phone, gstin, location: city, notes,
    supplierCode: getSupplierMasterCode({ name, party_type: "supplier" }),
    metadata: { gstRegistration, stateCode: state, contactNote: notes },
  };
}

function identityKeys(kind: MasterKind, doc: Record<string, unknown>) {
  const value = (key: string) => normalized(String(doc[key] ?? ""));
  if (kind === "items") {
    const design = value("parentCode"), code = value("code");
    const variant = JSON.stringify([design, value("colour"), value("size")]);
    const supplier = value("supplierGstin") || value("supplierName");
    return [
      code && "code:" + code,
      supplier && "article:" + JSON.stringify([supplier, value("article")]),
      design ? "variant:" + variant : !code && "item:" + value("title") + ":" + variant,
    ].filter((key): key is string => Boolean(key));
  }
  const phone = value("phone").replace(/\D/g, "").replace(/^(?:0091|91)(?=\d{10}$)/, "");
  const gstin = value("gstin");
  return [
    (kind === "supplier" || !phone) && "name:" + value("name"),
    phone && "phone:" + phone,
    gstin && "gstin:" + gstin,
  ].filter((key): key is string => Boolean(key));
}

/**
 * `ownRows` is for a CSV made from the shop's own file (lib/server/start-from-files.ts). Its "Original row" column says which
 * row of that file each line came from, and the review, the results and the corrections file then use that row number.
 */
export function prepareMasterCsv(kind: MasterKind, text: string, ownRows = false) {
  if (text.includes("\u0000")) throw new Error("Save the file as UTF-8 CSV without NUL characters.");
  const [header, ...records] = csvRecords(text, maxCsvRows);
  if (!header || !records.length) throw new Error("Choose a CSV with at least one data row.");
  const headers = header.values.map(normalized);
  if (!headers.includes("name") || new Set(headers).size !== headers.length || headers.includes("")) {
    throw new Error("Include a Name column and use unique, non-empty headers.");
  }
  const diagnostics = correctionColumns.map(normalized);
  const accepted = [...masterLists[kind].headers.map(normalized), ...diagnostics];
  const unsupported = headers.find(value => !accepted.includes(value));
  if (unsupported) throw new Error("Unsupported column “" + unsupported.slice(0, 100) + "”. Use the template for this list.");
  const corrected = diagnostics.every(value => headers.includes(value));
  if (!corrected && diagnostics.some(value => headers.includes(value))) {
    throw new Error("Keep all correction report columns or remove them together.");
  }
  const originals: number[] = [];
  const rows = records.map(({ line, values }) => {
    const fields = Object.fromEntries(headers.map((key, i) => {
      const original = values[i] || "";
      return [key, (corrected ? readCorrectionCell(original) : original).trim()];
    }));
    let document: ReturnType<typeof prepare> | null = null;
    let issue = "";
    try {
      if (values.length !== headers.length) throw new Error("Expected " + headers.length + " cells and found " + values.length + ".");
      document = prepare(kind, fields);
    } catch (error) {
      issue = (error as Error).message;
    }
    originals.push(Number(fields["original row"]));
    return { number: line, values, name: (fields.name || "").slice(0, 240), document, issue };
  });
  // They must be whole, below a header row and all different. Otherwise the CSV's own lines stay in use.
  if (ownRows && corrected && new Set(originals).size === rows.length
    && originals.every(row => Number.isInteger(row) && row > 1 && row <= 1_048_576)) {
    rows.forEach((row, index) => { row.number = originals[index]; });
  }
  const identities = new Map<string, Array<{ row: typeof rows[number]; value: string }>>();
  for (const row of rows) {
    if (!row.document) continue;
    for (const key of identityKeys(kind, row.document)) {
      const candidates = identities.get(key) || [];
      candidates.push({ row, value: JSON.stringify(row.document) });
      identities.set(key, candidates);
    }
  }
  for (const candidates of identities.values()) {
    if (new Set(candidates.map(candidate => candidate.value)).size > 1) {
      for (const { row } of candidates) row.issue = "Conflicting rows share an identity in this file.";
    }
  }
  return { headers: header.values, rows };
}
