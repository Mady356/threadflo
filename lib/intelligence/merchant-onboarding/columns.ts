/**
 * Column mapping for messy merchant headers onto Threadflo's master fields.
 *
 * Same deterministic approach as the Export Format agent (branch claude/export-format-mapping-agents, read for
 * reference only): exact field name 1.0, listed synonym 0.9, all synonym tokens present 0.6. Two columns tied for
 * a field leave it ambiguous rather than picking one. Item, supplier and customer fields land in the existing
 * master-CSV headers (`masterLists` in lib/threadflo/master-csv.ts). Personal contact columns are never read.
 */
import { masterLists } from "@/lib/threadflo/master-csv";
import type { Confidence, FieldMapping, SourceKind } from "./types";

type Target = {
  field: string;
  masterHeader: string | null;
  required: boolean;
  synonyms: string[];
};

const itemHeaders: readonly string[] = masterLists.items.headers;
const partyHeaders: readonly string[] = masterLists.customer.headers;
const master = (headers: readonly string[], header: string) => {
  if (!headers.includes(header))
    throw Error(`Master CSV header ${header} is missing`);
  return header;
};

const ITEM_TARGETS: Target[] = [
  {
    field: "name",
    masterHeader: master(itemHeaders, "Name"),
    required: true,
    synonyms: [
      "item name",
      "item",
      "product",
      "product name",
      "description",
      "item description",
      "product desc",
      "particulars",
      "stock item",
      "name of item",
      "article name",
    ],
  },
  {
    field: "code",
    masterHeader: master(itemHeaders, "Code"),
    required: false,
    synonyms: [
      "item code",
      "sku",
      "sku code",
      "article no",
      "barcode",
      "product code",
      "style code",
      "part no",
    ],
  },
  {
    field: "design",
    masterHeader: null,
    required: false,
    synonyms: ["design no", "design number", "dsn no", "design"],
  },
  {
    field: "category",
    masterHeader: master(itemHeaders, "Category"),
    required: false,
    synonyms: [
      "category",
      "group",
      "under",
      "stock group",
      "product type",
      "item group",
    ],
  },
  {
    field: "colour",
    masterHeader: master(itemHeaders, "Colour"),
    required: false,
    synonyms: ["color", "clr", "shade", "colour name"],
  },
  {
    field: "size",
    masterHeader: master(itemHeaders, "Size"),
    required: false,
    synonyms: ["sz", "sizes"],
  },
  {
    field: "hsn",
    masterHeader: master(itemHeaders, "HSN"),
    required: false,
    synonyms: ["hsn code", "hsn sac", "hsn/sac"],
  },
  {
    field: "unit",
    masterHeader: master(itemHeaders, "Unit"),
    required: false,
    synonyms: ["uom", "units", "base unit", "base units"],
  },
  {
    field: "price",
    masterHeader: master(itemHeaders, "Price"),
    required: false,
    synonyms: [
      "mrp",
      "selling price",
      "sale price",
      "retail price",
      "sp",
      "mrp rs",
      "rate",
    ],
  },
  {
    field: "quantity",
    masterHeader: null,
    required: false,
    synonyms: [
      "qty",
      "stock",
      "closing balance",
      "closing qty",
      "closing stock",
      "qty in hand",
      "op stock",
      "opening stock",
      "balance qty",
      "in stock",
    ],
  },
  {
    field: "fabric",
    masterHeader: master(itemHeaders, "Fabric"),
    required: false,
    synonyms: ["material"],
  },
  {
    field: "supplier",
    masterHeader: master(itemHeaders, "Supplier name"),
    required: false,
    synonyms: ["supplier", "vendor", "vendor name"],
  },
];

const PARTY_TARGETS: Target[] = [
  {
    field: "name",
    masterHeader: master(partyHeaders, "Name"),
    required: true,
    synonyms: [
      "party",
      "party name",
      "ledger",
      "ledger name",
      "account name",
      "customer name",
      "supplier name",
    ],
  },
  {
    field: "group",
    masterHeader: null,
    required: false,
    synonyms: ["under", "parent", "ledger group", "party type", "type"],
  },
  {
    field: "gstin",
    masterHeader: master(partyHeaders, "GSTIN"),
    required: false,
    synonyms: ["gst no", "gst number", "gstin/uin", "gstin uin", "gst"],
  },
  {
    field: "state",
    masterHeader: master(partyHeaders, "State"),
    required: false,
    synonyms: ["state name"],
  },
  {
    field: "city",
    masterHeader: master(partyHeaders, "City"),
    required: false,
    synonyms: ["place", "town"],
  },
];

const ORDER_TARGETS: Target[] = [
  {
    field: "ref",
    masterHeader: null,
    required: true,
    synonyms: [
      "order no",
      "order",
      "order id",
      "order ref",
      "booking no",
      "ref no",
    ],
  },
  {
    field: "party",
    masterHeader: null,
    required: false,
    synonyms: ["customer", "customer name", "party", "party name"],
  },
  {
    field: "item",
    masterHeader: null,
    required: true,
    synonyms: [
      "item name",
      "product",
      "description",
      "design",
      "item description",
    ],
  },
  {
    field: "quantity",
    masterHeader: null,
    required: false,
    synonyms: ["qty", "pcs"],
  },
  {
    field: "due",
    masterHeader: null,
    required: false,
    synonyms: ["due date", "delivery date", "promised date", "trial date"],
  },
  {
    field: "advance",
    masterHeader: null,
    required: false,
    synonyms: ["advance paid", "advance amount", "advance received"],
  },
  {
    field: "status",
    masterHeader: null,
    required: false,
    synonyms: ["order status", "stage"],
  },
  {
    field: "date",
    masterHeader: null,
    required: false,
    synonyms: ["order date", "booked on", "booking date"],
  },
];

const JOB_TARGETS: Target[] = [
  {
    field: "ref",
    masterHeader: null,
    required: true,
    synonyms: ["job no", "job", "job id", "job card", "slip no", "issue slip"],
  },
  {
    field: "party",
    masterHeader: null,
    required: false,
    synonyms: [
      "karigar",
      "karigar name",
      "worker",
      "tailor",
      "jobber",
      "artisan",
    ],
  },
  {
    field: "item",
    masterHeader: null,
    required: true,
    synonyms: ["item name", "design", "product", "description"],
  },
  {
    field: "quantity",
    masterHeader: null,
    required: false,
    synonyms: ["given", "qty given", "issued qty", "quantity issued", "qty"],
  },
  {
    field: "cameBack",
    masterHeader: null,
    required: false,
    synonyms: [
      "came back",
      "qty received",
      "received qty",
      "received",
      "returned",
    ],
  },
  {
    field: "date",
    masterHeader: null,
    required: false,
    synonyms: ["issue date", "given on", "issued on"],
  },
  {
    field: "stage",
    masterHeader: null,
    required: false,
    synonyms: ["process", "work", "job type"],
  },
  {
    field: "status",
    masterHeader: null,
    required: false,
    synonyms: ["job status"],
  },
];

export const TARGETS: Record<SourceKind, Target[]> = {
  item_list: ITEM_TARGETS,
  tally_stock_items: ITEM_TARGETS,
  ledger_list: PARTY_TARGETS,
  open_orders: ORDER_TARGETS,
  karigar_jobs: JOB_TARGETS,
};

export const headerTokens = (header: string) =>
  String(header)
    .toLowerCase()
    .replace(/[₹()[\].:#_\-/\\]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && t !== "rs" && t !== "inr");
const norm = (header: string) => headerTokens(header).join(" ");

const PERSONAL = new Set([
  "phone",
  "mobile",
  "mob",
  "whatsapp",
  "email",
  "mail",
  "address",
  "pincode",
  "pin",
  "pan",
  "aadhaar",
  "aadhar",
  "contact",
  "cell",
]);
/** Personal contact columns. Their values are never read into the proposal. */
export const personalHeader = (header: string) =>
  headerTokens(header).some((t) => PERSONAL.has(t));

function score(header: string, target: Target) {
  const h = norm(header);
  if (!h) return null;
  if (h === norm(target.field)) return { score: 1, via: target.field };
  for (const s of target.synonyms)
    if (h === norm(s)) return { score: 0.9, via: s };
  const tokens = new Set(headerTokens(header));
  for (const s of target.synonyms) {
    const want = headerTokens(s);
    if (
      want.length >= 2 &&
      want.every((t) => tokens.has(t)) &&
      tokens.size - want.length <= 2
    )
      return { score: 0.6, via: s };
  }
  return null;
}

const band = (s: number): Confidence =>
  s >= 1 ? "high" : s >= 0.9 ? "medium" : "low";

export function mapColumns(kind: SourceKind, headers: string[]) {
  const targets = TARGETS[kind];
  const personal = new Set(
    headers.flatMap((h, i) => (personalHeader(h) ? [i] : [])),
  );
  const scored = targets.map((t) => ({
    target: t,
    candidates: headers
      .map((h, index) => ({
        index,
        header: String(h),
        match: personal.has(index) ? null : score(h, t),
      }))
      .filter((c) => c.match)
      .map((c) => ({
        index: c.index,
        header: c.header,
        score: c.match!.score,
        via: c.match!.via,
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index),
  }));
  const taken = new Map<number, number>();
  const order = [...scored].sort(
    (a, b) => (b.candidates[0]?.score ?? 0) - (a.candidates[0]?.score ?? 0),
  );
  const result = new Map<string, FieldMapping>();
  for (const { target, candidates } of order) {
    const free = candidates.filter((c) => !taken.has(c.index));
    const top = free[0];
    const tied = top ? free.filter((c) => c.score === top.score) : [];
    const base = {
      field: target.field,
      masterHeader: target.masterHeader,
      required: target.required,
      candidates: candidates.map(({ index, header, score }) => ({
        index,
        header,
        score,
      })),
    };
    if (!top) {
      result.set(target.field, {
        ...base,
        status: "unmapped",
        column: null,
        score: null,
        confidence: null,
        via: null,
      });
    } else if (tied.length > 1) {
      result.set(target.field, {
        ...base,
        status: "ambiguous",
        column: null,
        score: top.score,
        confidence: null,
        via: null,
      });
    } else {
      taken.set(top.index, top.score);
      result.set(target.field, {
        ...base,
        status: "mapped",
        column: { index: top.index, header: top.header },
        score: top.score,
        confidence: band(top.score),
        via: top.via,
      });
    }
  }
  const fields = targets.map((t) => result.get(t.field)!);
  const used = new Set(
    fields.flatMap((f) => (f.column ? [f.column.index] : [])),
  );
  const ignored = headers.flatMap((h, index) =>
    used.has(index)
      ? []
      : [
          {
            index,
            header: String(h),
            reason: personal.has(index)
              ? ("personal" as const)
              : ("not_needed" as const),
          },
        ],
  );
  return { fields, ignored, personal };
}
