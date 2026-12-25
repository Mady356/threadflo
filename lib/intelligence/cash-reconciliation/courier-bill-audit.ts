import {
  type CourierRateCard,
  type ZoneTable,
  expectedCodFeePaise,
  expectedFreightPaise,
  slabWeightGrams,
  zoneFor,
  zoneKey,
} from "../courier-rates";
import {
  type Caveat,
  proposalIdentity,
  rupees,
  staffSlot,
} from "../proposal-identity";

/**
 * Courier bill audit (INT-AGT-008, build-for-review).
 *
 * Stand-alone: it needs only two files a shop already has. The courier's invoice or
 * billing lines, and the shop's own shipment list. Nothing else in Threadflo has to be
 * set up. It checks the bill against the shop's records and against itself, lists what
 * looks wrong per AWB with the evidence, totals the rupees in question per kind, and
 * writes a draft note for staff to review and send themselves.
 *
 * It never files a dispute, never contacts the courier and never changes a record.
 * A rate card, zone table and volumetric divisor are used only when the shop supplies
 * them, each with its source. None is assumed.
 *
 * File cells are untrusted data. Only validated AWBs, zone labels, numbers and mapped
 * enums reach the output; no other cell text is copied.
 */

// ---------------------------------------------------------------------------
// Step 1: column mapping for unknown courier formats
// ---------------------------------------------------------------------------

export type CourierFileKind = "invoice" | "shipments";
export const MAX_COURIER_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_COURIER_ROWS = 5000;

export type InvoiceField =
  | "awb"
  | "chargedWeight"
  | "zone"
  | "freight"
  | "codFee"
  | "rtoCharge"
  | "otherCharges";
export type ShipmentField =
  | "awb"
  | "deadWeight"
  | "length"
  | "breadth"
  | "height"
  | "dimensions"
  | "paymentMode"
  | "status"
  | "orderValue"
  | "originPin"
  | "destinationPin";
type Field = InvoiceField | ShipmentField;

const AWB_ALIASES = [
  "awb",
  "awbno",
  "awbnumber",
  "awbcode",
  "waybill",
  "waybillno",
  "waybillnumber",
  "trackingid",
  "trackingno",
  "trackingnumber",
  "consignmentno",
  "consignmentnumber",
  "docketno",
];

/** Header aliases after normalisation (lower case, unit words and punctuation removed). */
const ALIASES: Record<CourierFileKind, Record<string, string[]>> = {
  invoice: {
    awb: AWB_ALIASES,
    chargedWeight: [
      "chargedweight",
      "chargeableweight",
      "billedweight",
      "billingweight",
      "appliedweight",
    ],
    zone: ["zone", "billedzone", "billingzone", "appliedzone"],
    freight: [
      "freight",
      "freightcharge",
      "freightcharges",
      "forwardcharge",
      "forwardcharges",
      "forwardfreight",
      "shippingcharge",
      "shippingcharges",
      "basefreight",
    ],
    codFee: [
      "codfee",
      "codfees",
      "codcharge",
      "codcharges",
      "codhandling",
      "codhandlingcharge",
      "codhandlingcharges",
    ],
    rtoCharge: [
      "rtocharge",
      "rtocharges",
      "rtofreight",
      "rtofee",
      "returncharge",
      "returncharges",
    ],
    otherCharges: [
      "othercharge",
      "othercharges",
      "other",
      "misccharge",
      "misccharges",
    ],
  },
  shipments: {
    awb: AWB_ALIASES,
    deadWeight: [
      "deadweight",
      "weight",
      "declaredweight",
      "actualweight",
      "packageweight",
    ],
    length: ["length", "l"],
    breadth: ["breadth", "width", "b", "w"],
    height: ["height", "h"],
    dimensions: ["dimensions", "dimension", "lbh", "lxbxh"],
    paymentMode: [
      "paymentmode",
      "paymentmethod",
      "paymenttype",
      "payment",
      "mode",
    ],
    status: ["status", "shipmentstatus", "deliverystatus", "currentstatus"],
    orderValue: [
      "ordervalue",
      "orderamount",
      "ordertotal",
      "invoicevalue",
      "amount",
    ],
    originPin: [
      "originpin",
      "originpincode",
      "pickuppin",
      "pickuppincode",
      "frompin",
      "frompincode",
    ],
    destinationPin: [
      "destinationpin",
      "destinationpincode",
      "deliverypin",
      "deliverypincode",
      "customerpincode",
      "shippingpincode",
      "topin",
      "pin",
      "pincode",
    ],
  },
};

const REQUIRED: Record<CourierFileKind, Field[]> = {
  invoice: ["awb"],
  shipments: ["awb"],
};

export type WeightUnit = "kg" | "g";

export type ColumnMappingOverrides = {
  /** Field → the file's own header text for that column (case-insensitive). */
  columns?: Partial<Record<Field, string>>;
  weightUnit?: WeightUnit;
  /** Dimensions are only ever read as centimetres; set this to confirm that. */
  dimensionUnit?: "cm";
};

export type ColumnMapping = {
  kind: CourierFileKind;
  status: "ready" | "needs_mapping";
  /** Field → zero-based column index, or null when no column is mapped. */
  columns: Record<string, number | null>;
  /** Null when the weight header names no unit and staff have not said which it is. */
  weightUnit: WeightUnit | null;
  dimensionUnit: "cm" | null;
  missingRequired: string[];
  /** Fields that more than one column could be; staff must choose. */
  ambiguous: { field: string; columns: number[] }[];
  /** Column indexes the mapping does not use. Their content is never read. */
  unusedColumns: number[];
  questions: string[];
};

function csvCells(line: string): string[] | null {
  const values: string[] = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy;
  while (true) {
    const match = cell.exec(line);
    if (!match) return null;
    values.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    if (!match[3]) return values;
  }
}

const UNIT_WORDS: Record<string, WeightUnit | "cm" | "money"> = {
  kg: "kg",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  g: "g",
  gm: "g",
  gms: "g",
  gram: "g",
  grams: "g",
  cm: "cm",
  cms: "cm",
  inr: "money",
  rs: "money",
  rupees: "money",
};

function readHeader(raw: string) {
  const words = raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const units = words.map((w) => UNIT_WORDS[w]).filter(Boolean);
  // A lone "g" or "b" style header is a name, not a unit.
  const names =
    words.length > 1 ? words.filter((w) => !(w in UNIT_WORDS)) : words;
  return { name: names.join(""), units };
}

/**
 * Propose a column mapping from the header row. Matching is by known header aliases
 * only. Nothing is inferred from cell values, and an ambiguous or missing required
 * column returns `needs_mapping` with a plain question for staff instead of a guess.
 */
export function proposeColumnMapping(
  kind: CourierFileKind,
  headerLine: string,
  overrides: ColumnMappingOverrides = {},
): ColumnMapping {
  const headers = csvCells(headerLine.replace(/^\uFEFF/, "")) ?? [];
  const read = headers.map(readHeader);
  const fields = Object.keys(ALIASES[kind]);
  const columns: Record<string, number | null> = {};
  const ambiguous: ColumnMapping["ambiguous"] = [];
  const questions: string[] = [];

  for (const field of fields) {
    const chosen = overrides.columns?.[field as Field];
    if (typeof chosen === "string") {
      const wanted = chosen.trim().toLowerCase();
      const at = headers
        .map((h, i) => (h.toLowerCase() === wanted ? i : -1))
        .filter((i) => i >= 0);
      columns[field] = at.length === 1 ? at[0] : null;
      if (at.length !== 1)
        questions.push(
          `The column chosen for "${field}" is not in the header row exactly once.`,
        );
      continue;
    }
    const matches = read
      .map((h, i) => (ALIASES[kind][field].includes(h.name) ? i : -1))
      .filter((i) => i >= 0);
    if (matches.length === 1) columns[field] = matches[0];
    else {
      columns[field] = null;
      if (matches.length > 1) {
        ambiguous.push({ field, columns: matches });
        questions.push(
          `Columns ${matches.map((i) => i + 1).join(" and ")} could both be "${field}". Which one is it?`,
        );
      }
    }
  }
  // One column cannot serve two fields.
  const used = new Map<number, string>();
  for (const field of fields) {
    const at = columns[field];
    if (at === null) continue;
    if (used.has(at)) {
      questions.push(
        `Column ${at + 1} is mapped to both "${used.get(at)}" and "${field}".`,
      );
      columns[field] = null;
    } else used.set(at, field);
  }

  const weightField = kind === "invoice" ? "chargedWeight" : "deadWeight";
  const weightAt = columns[weightField];
  const headerUnits = weightAt === null ? [] : read[weightAt].units;
  const headerWeightUnit =
    headerUnits.includes("kg") && !headerUnits.includes("g")
      ? "kg"
      : headerUnits.includes("g") && !headerUnits.includes("kg")
        ? "g"
        : null;
  const weightUnit = overrides.weightUnit ?? headerWeightUnit;
  if (weightAt !== null && weightUnit === null)
    questions.push(
      "Is the weight column in kilograms or grams? The header does not say.",
    );

  let dimensionUnit: "cm" | null = null;
  if (kind === "shipments") {
    const dimensionColumns = ["length", "breadth", "height", "dimensions"]
      .map((f) => columns[f])
      .filter((i): i is number => i !== null);
    const allCm =
      dimensionColumns.length > 0 &&
      dimensionColumns.every((i) => read[i].units.includes("cm"));
    dimensionUnit = overrides.dimensionUnit ?? (allCm ? "cm" : null);
    if (dimensionColumns.length && dimensionUnit === null)
      questions.push(
        "Are the dimensions in centimetres? The headers do not say.",
      );
  }

  const missingRequired = REQUIRED[kind].filter((f) => columns[f] === null);
  for (const field of missingRequired)
    if (!ambiguous.some((a) => a.field === field))
      questions.push(`Which column holds "${field}"?`);
  const mapped = new Set(Object.values(columns).filter((i) => i !== null));
  return {
    kind,
    status: missingRequired.length ? "needs_mapping" : "ready",
    columns,
    weightUnit,
    dimensionUnit,
    missingRequired,
    ambiguous,
    unusedColumns: headers.map((_, i) => i).filter((i) => !mapped.has(i)),
    questions,
  };
}

// ---------------------------------------------------------------------------
// Step 2: read rows through the mapping
// ---------------------------------------------------------------------------

export type InvoiceLine = {
  line: number;
  awb: string;
  chargedWeightGrams: number | null;
  zone: string | null;
  /** Integer paise as strings; null means the cell was blank or unreadable, not zero. */
  freightPaise: string | null;
  codFeePaise: string | null;
  rtoChargePaise: string | null;
  otherChargesPaise: string | null;
};

export type ShopPaymentMode = "cod" | "prepaid" | "unknown";
export type ShopShipmentStatus =
  "delivered" | "rto" | "in_transit" | "cancelled" | "lost" | "unknown";

export type ShopShipment = {
  line: number;
  awb: string;
  deadWeightGrams: number | null;
  lengthCm: number | null;
  breadthCm: number | null;
  heightCm: number | null;
  paymentMode: ShopPaymentMode;
  status: ShopShipmentStatus;
  orderValuePaise: string | null;
  originPin: string | null;
  destinationPin: string | null;
};

export type RejectedRow = {
  line: number;
  reason: "invalid_csv" | "invalid_awb" | "wrong_column_count";
};

export type ParsedCourierFile<Row> = {
  status: "parsed" | "needs_mapping" | "invalid_file";
  mapping: ColumnMapping | null;
  rows: Row[];
  rejected: RejectedRow[];
  /** Cells that were present but unreadable, per field. They are treated as unknown. */
  unreadable: { field: string; count: number }[];
  caveats: Caveat[];
};

const AWB = /^[A-Za-z0-9][A-Za-z0-9-]{5,29}$/;
const ZONE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,19}$/;

const cleanAwb = (value: string) => {
  const awb = value.replace(/^'/, "").replace(/\s+/g, "").toUpperCase();
  return AWB.test(awb) ? awb : null;
};

/** Rupee cell → integer paise string. Undefined when present but unreadable. */
function moneyCell(value: string): string | null | undefined {
  const text = value.replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "");
  if (!text) return null;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return undefined;
  const [whole, fraction = ""] = text.split(".");
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))).toString();
}

function decimalCell(value: string): number | null | undefined {
  if (!value) return null;
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(value)) return undefined;
  return Number(value);
}

function weightCell(
  value: string,
  unit: WeightUnit | null,
): number | null | undefined {
  const n = decimalCell(value);
  if (n === null || n === undefined) return n;
  if (unit === null) return null;
  const grams = Math.round(unit === "kg" ? n * 1000 : n);
  return grams > 0 ? grams : null;
}

const flat = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

const PAYMENT: Record<string, ShopPaymentMode> = {
  cod: "cod",
  cashondelivery: "cod",
  prepaid: "prepaid",
  paid: "prepaid",
  online: "prepaid",
  onlinepayment: "prepaid",
};
const STATUS: Record<string, ShopShipmentStatus> = {
  delivered: "delivered",
  rto: "rto",
  rtodelivered: "rto",
  rtoinitiated: "rto",
  rtointransit: "rto",
  rtoreceived: "rto",
  returned: "rto",
  returnedtoorigin: "rto",
  refused: "rto",
  intransit: "in_transit",
  shipped: "in_transit",
  outfordelivery: "in_transit",
  pickedup: "in_transit",
  cancelled: "cancelled",
  canceled: "cancelled",
  lost: "lost",
};

const pinCell = (value: string) => {
  const pin = value.replace(/\s+/g, "");
  return /^[1-9]\d{5}$/.test(pin) ? pin : null;
};

function parseFile<Row>(
  kind: CourierFileKind,
  csv: string,
  overrides: ColumnMappingOverrides | undefined,
  build: (
    cell: (field: string) => string,
    line: number,
    mapping: ColumnMapping,
    bad: (field: string) => void,
  ) => Row | null,
): ParsedCourierFile<Row> {
  const empty = { rows: [], rejected: [], unreadable: [] };
  if (
    typeof csv !== "string" ||
    new TextEncoder().encode(csv).length > MAX_COURIER_FILE_BYTES
  )
    return {
      status: "invalid_file",
      mapping: null,
      ...empty,
      caveats: [
        {
          code: "file_too_large",
          detail: "The file is missing or over 2 MiB.",
        },
      ],
    };
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/);
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  if (lines.length < 2 || lines.length - 1 > MAX_COURIER_ROWS)
    return {
      status: "invalid_file",
      mapping: null,
      ...empty,
      caveats: [
        {
          code: "source_missing",
          detail: `The file needs a header row and 1 to ${MAX_COURIER_ROWS} data rows.`,
        },
      ],
    };
  const mapping = proposeColumnMapping(kind, lines[0], overrides);
  if (mapping.status !== "ready")
    return {
      status: "needs_mapping",
      mapping,
      ...empty,
      caveats: [
        {
          code: "mapping_needed",
          detail:
            "Staff must confirm the column mapping before the file is read.",
        },
      ],
    };
  const width = (csvCells(lines[0].replace(/^\uFEFF/, "")) ?? []).length;
  const rows: Row[] = [];
  const rejected: RejectedRow[] = [];
  const unreadable = new Map<string, number>();
  lines.slice(1).forEach((raw, index) => {
    const line = index + 2;
    if (!raw.trim()) return;
    const cells = csvCells(raw);
    if (!cells) return void rejected.push({ line, reason: "invalid_csv" });
    if (cells.length !== width)
      return void rejected.push({ line, reason: "wrong_column_count" });
    const cell = (field: string) => {
      const at = mapping.columns[field];
      return at === null || at === undefined ? "" : cells[at];
    };
    const row = build(cell, line, mapping, (field) =>
      unreadable.set(field, (unreadable.get(field) ?? 0) + 1),
    );
    if (row) rows.push(row);
    else rejected.push({ line, reason: "invalid_awb" });
  });
  const caveats: Caveat[] = [];
  const weightField = kind === "invoice" ? "chargedWeight" : "deadWeight";
  if (mapping.columns[weightField] !== null && mapping.weightUnit === null)
    caveats.push({
      code: "weight_unit_unknown",
      detail:
        "The weight column's unit (kg or g) is not stated, so weights are not read.",
    });
  if (
    kind === "shipments" &&
    mapping.dimensionUnit === null &&
    ["length", "breadth", "height", "dimensions"].some(
      (f) => mapping.columns[f] !== null,
    )
  )
    caveats.push({
      code: "dimension_unit_unknown",
      detail:
        "The dimension columns do not say centimetres, so dimensions are not read.",
    });
  if (rejected.length)
    caveats.push({
      code: "rows_rejected",
      detail: `${rejected.length} row(s) could not be read and are left out.`,
    });
  return {
    status: "parsed",
    mapping,
    rows,
    rejected,
    unreadable: [...unreadable]
      .map(([field, count]) => ({ field, count }))
      .sort((a, b) => (a.field < b.field ? -1 : 1)),
    caveats,
  };
}

/** Read the courier's invoice or billing-lines CSV through a column mapping. */
export function parseCourierInvoice(
  csv: string,
  overrides?: ColumnMappingOverrides,
): ParsedCourierFile<InvoiceLine> {
  return parseFile("invoice", csv, overrides, (cell, line, mapping, bad) => {
    const awb = cleanAwb(cell("awb"));
    if (!awb) return null;
    const read = <T>(field: string, value: T | null | undefined) => {
      if (value === undefined) bad(field);
      return value ?? null;
    };
    const zoneText = cell("zone").replace(/\s+/g, " ");
    const zone = !zoneText ? null : ZONE.test(zoneText) ? zoneText : undefined;
    return {
      line,
      awb,
      chargedWeightGrams: read(
        "chargedWeight",
        weightCell(cell("chargedWeight"), mapping.weightUnit),
      ),
      zone: read("zone", zone),
      freightPaise: read("freight", moneyCell(cell("freight"))),
      codFeePaise: read("codFee", moneyCell(cell("codFee"))),
      rtoChargePaise: read("rtoCharge", moneyCell(cell("rtoCharge"))),
      otherChargesPaise: read("otherCharges", moneyCell(cell("otherCharges"))),
    };
  });
}

/** Read the shop's own shipment list CSV through a column mapping. */
export function parseShipmentList(
  csv: string,
  overrides?: ColumnMappingOverrides,
): ParsedCourierFile<ShopShipment> {
  return parseFile("shipments", csv, overrides, (cell, line, mapping, bad) => {
    const awb = cleanAwb(cell("awb"));
    if (!awb) return null;
    const read = <T>(field: string, value: T | null | undefined) => {
      if (value === undefined) bad(field);
      return value ?? null;
    };
    let dims: (number | null | undefined)[] = [
      decimalCell(cell("length")),
      decimalCell(cell("breadth")),
      decimalCell(cell("height")),
    ];
    const combined = cell("dimensions");
    if (combined) {
      const parts = combined.toLowerCase().split(/\s*[x×*]\s*/);
      dims =
        parts.length === 3
          ? parts.map((p) => decimalCell(p.trim()) ?? undefined)
          : [undefined, undefined, undefined];
    }
    if (dims.some((d) => d === undefined)) bad("dimensions");
    const usable =
      mapping.dimensionUnit === "cm" &&
      dims.every((d) => typeof d === "number" && d > 0);
    const payment = flat(cell("paymentMode"));
    const status = flat(cell("status"));
    return {
      line,
      awb,
      deadWeightGrams: read(
        "deadWeight",
        weightCell(cell("deadWeight"), mapping.weightUnit),
      ),
      lengthCm: usable ? (dims[0] as number) : null,
      breadthCm: usable ? (dims[1] as number) : null,
      heightCm: usable ? (dims[2] as number) : null,
      paymentMode: PAYMENT[payment] ?? "unknown",
      status: STATUS[status] ?? "unknown",
      orderValuePaise: read("orderValue", moneyCell(cell("orderValue"))),
      originPin: pinCell(cell("originPin")),
      destinationPin: pinCell(cell("destinationPin")),
    };
  });
}

// ---------------------------------------------------------------------------
// Step 3: the audit
// ---------------------------------------------------------------------------

/**
 * This agent's choice, not calibrated on real data. The volumetric divisor has no
 * default: it differs by courier and service, so it is used only when the shop gives
 * it together with where it came from.
 */
export const COURIER_BILL_AUDIT_CONFIG = {
  volumetricDivisor: {
    /** Cubic centimetres per kilogram (L × B × H ÷ this = volumetric kg). */
    cm3PerKg: null as number | null,
    /** Where the shop took the divisor from, e.g. "Rate card dated 2026-10-01". */
    source: null as string | null,
  },
  /** Charged weight may exceed the expected billable weight by this much (grams). */
  weightToleranceGrams: 100,
  /**
   * Used instead when no billing slab is known: couriers bill in weight slabs, so a
   * small excess over the unrounded weight is expected and is not reported.
   */
  weightToleranceNoSlabGrams: 500,
  /** Amount differences up to this (paise) are ignored. ₹1. */
  amountTolerancePaise: 100,
  /**
   * Without a rate card: a COD fee is "inconsistent" when at least this many shipments
   * of equal or higher value on the same invoice were charged a lower fee.
   */
  codInconsistencyMinWitnesses: 3,
  /** Above this share of billed AWBs missing from the shop's list, that finding is withheld. */
  unmatchedShareWithheld: 0.5,
  /** AWBs written out in the draft note; the rest are referred to an attached list. */
  maxNoteItems: 20,
};
export type CourierBillAuditConfig = typeof COURIER_BILL_AUDIT_CONFIG;

export const FINDING_KINDS = [
  "weight_overcharge",
  "awb_billed_twice",
  "awb_not_in_list",
  "rto_on_delivered",
  "forward_charged_twice",
  "cod_fee_on_prepaid",
  "cod_fee_above_rate_card",
  "cod_fee_inconsistent",
  "zone_mismatch",
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export type BillFinding = {
  kind: FindingKind;
  awb: string;
  /** Invoice file line numbers the finding rests on. */
  lines: number[];
  /** Rupees in question in integer paise; null when it cannot be worked out (never zero). */
  amountPaise: string | null;
  amountBasis:
    "billed_charge" | "rate_card_difference" | "not_computed_without_rate_card";
  detail: string;
  evidence: Record<string, string | number | null>;
  caveats: Caveat[];
};

export type DisputeCase = {
  kind: "courier_bill_dispute";
  awb: string;
  fingerprint: string;
  revision: string;
  /** Everything billed for this AWB across its lines; null when no charge was readable. */
  billedPaise: string | null;
  findings: BillFinding[];
  /** Known rupees in question, capped at what was billed so overlapping findings are not double counted. */
  amountInQuestionPaise: string;
  unknownAmountCount: number;
  authorizedActions: [];
};

export type WeightAbstention = {
  awb: string;
  reason:
    | "charged_weight_missing"
    | "declared_weight_missing"
    | "dimensions_missing"
    | "volumetric_divisor_missing";
};

export type CourierBillAuditInput = {
  invoice: InvoiceLine[];
  shipments: ShopShipment[];
  /** Typed by staff; shown in the draft only when it is a plain reference. */
  invoiceReference?: string | null;
  courierAccount?: string | null;
  rateCard?: CourierRateCard | null;
  zoneTable?: ZoneTable | null;
  config?: Partial<CourierBillAuditConfig>;
};

export type CourierBillAuditResult = {
  kind: "courier_bill_audit";
  status: "audited" | "abstained";
  fingerprint: string;
  revision: string;
  counts: {
    invoiceLines: number;
    billedAwbs: number;
    matchedAwbs: number;
    awbsInQuestion: number;
  };
  totals: {
    kind: FindingKind;
    count: number;
    amountPaise: string;
    unknownAmountCount: number;
  }[];
  amountInQuestionPaise: string;
  unknownAmountCount: number;
  disputes: DisputeCase[];
  weightCheck: {
    checked: number;
    abstained: WeightAbstention[];
    divisor: { cm3PerKg: number; source: string } | null;
  };
  checksNotRun: Caveat[];
  draftNote: string | null;
  caveats: Caveat[];
  /** The engine never files a dispute or contacts the courier. */
  filesDispute: false;
  authorizedActions: [];
};

const big = (value: string | null) =>
  value !== null && /^\d{1,17}$/.test(value) ? BigInt(value) : null;
const positive = (value: string | null) => {
  const n = big(value);
  return n !== null && n > 0n ? n : null;
};
const sum = (values: (bigint | null)[]) => {
  const known = values.filter((v): v is bigint => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0n) : null;
};
const kg = (grams: number) => `${(grams / 1000).toFixed(3)} kg`;
const lineTotal = (l: InvoiceLine) =>
  sum([
    big(l.freightPaise),
    big(l.codFeePaise),
    big(l.rtoChargePaise),
    big(l.otherChargesPaise),
  ]);
const lineKey = (l: InvoiceLine) =>
  [
    l.chargedWeightGrams,
    zoneKey(l.zone),
    l.freightPaise,
    l.codFeePaise,
    l.rtoChargePaise,
    l.otherChargesPaise,
  ].join("|");
const plainReference = (value: string | null | undefined) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,39}$/.test(value)
    ? value
    : null;

function volumetricGrams(s: ShopShipment, cm3PerKg: number) {
  if (s.lengthCm === null || s.breadthCm === null || s.heightCm === null)
    return null;
  const cm3 = s.lengthCm * s.breadthCm * s.heightCm;
  return Math.ceil(Math.round((cm3 / cm3PerKg) * 1_000_000) / 1000);
}

const NOTE_LABEL: Record<FindingKind, string> = {
  weight_overcharge: "Charged weight above our record",
  awb_billed_twice: "Same line billed more than once",
  awb_not_in_list: "AWB not in our shipment records",
  rto_on_delivered: "RTO charged on a delivered shipment",
  forward_charged_twice: "Forward freight charged more than once",
  cod_fee_on_prepaid: "COD fee on a prepaid order",
  cod_fee_above_rate_card: "COD fee above the rate card",
  cod_fee_inconsistent: "COD fee out of line with the rest of this invoice",
  zone_mismatch: "Zone does not match the PIN pair",
};

export function auditCourierBill(
  input: CourierBillAuditInput,
): CourierBillAuditResult {
  const config: CourierBillAuditConfig = {
    ...COURIER_BILL_AUDIT_CONFIG,
    ...input.config,
  };
  const tolerance = BigInt(config.amountTolerancePaise);
  const caveats: Caveat[] = [];
  const checksNotRun: Caveat[] = [];
  const invoiceReference = plainReference(input.invoiceReference);
  const courierAccount = plainReference(input.courierAccount);
  const rateCard = input.rateCard?.source?.trim() ? input.rateCard : null;
  const zoneTable = input.zoneTable?.source?.trim() ? input.zoneTable : null;
  if (input.rateCard && !rateCard)
    caveats.push({
      code: "unverified",
      detail: "The rate card has no source, so it is not used.",
    });
  if (input.zoneTable && !zoneTable)
    caveats.push({
      code: "unverified",
      detail: "The zone table has no source, so it is not used.",
    });
  const rawDivisor = config.volumetricDivisor;
  const divisor =
    rawDivisor &&
    typeof rawDivisor.cm3PerKg === "number" &&
    rawDivisor.cm3PerKg > 0 &&
    rawDivisor.source?.trim()
      ? { cm3PerKg: rawDivisor.cm3PerKg, source: rawDivisor.source.trim() }
      : null;

  // Invoice lines by AWB. Rows that are not well-formed are dropped, not guessed at.
  const byAwb = new Map<string, InvoiceLine[]>();
  let invalidLines = 0;
  for (const line of input.invoice) {
    if (typeof line?.awb !== "string" || !AWB.test(line.awb)) {
      invalidLines++;
      continue;
    }
    byAwb.set(line.awb, [...(byAwb.get(line.awb) ?? []), line]);
  }
  if (invalidLines)
    caveats.push({
      code: "rows_rejected",
      detail: `${invalidLines} invoice line(s) have no valid AWB and are left out.`,
    });

  // The shop's list by AWB. The same AWB with different facts is a conflict: those AWBs
  // are known to the shop, but no shop-side check is made against them.
  const shop = new Map<string, ShopShipment>();
  const conflicted = new Set<string>();
  for (const row of input.shipments) {
    if (typeof row?.awb !== "string" || !AWB.test(row.awb)) continue;
    const seen = shop.get(row.awb);
    const facts = (s: ShopShipment) =>
      [
        s.deadWeightGrams,
        s.lengthCm,
        s.breadthCm,
        s.heightCm,
        s.paymentMode,
        s.status,
        s.orderValuePaise,
        s.originPin,
        s.destinationPin,
      ].join("|");
    if (seen && facts(seen) !== facts(row)) conflicted.add(row.awb);
    else shop.set(row.awb, row);
  }
  if (conflicted.size)
    caveats.push({
      code: "source_conflict",
      detail: `${conflicted.size} AWB(s) appear in the shipment list with disagreeing facts; checks that need the shop's record are skipped for them.`,
    });

  const awbs = [...byAwb.keys()].sort();
  const base = {
    kind: "courier_bill_audit" as const,
    filesDispute: false as const,
    authorizedActions: [] as [],
  };
  const identity = (material: unknown) =>
    proposalIdentity(
      "courier_bill_audit",
      { courier: courierAccount, invoice: invoiceReference },
      material,
    );
  if (!awbs.length)
    return {
      ...base,
      status: "abstained",
      ...identity({ empty: true }),
      counts: {
        invoiceLines: 0,
        billedAwbs: 0,
        matchedAwbs: 0,
        awbsInQuestion: 0,
      },
      totals: FINDING_KINDS.map((kind) => ({
        kind,
        count: 0,
        amountPaise: "0",
        unknownAmountCount: 0,
      })),
      amountInQuestionPaise: "0",
      unknownAmountCount: 0,
      disputes: [],
      weightCheck: { checked: 0, abstained: [], divisor },
      checksNotRun,
      draftNote: null,
      caveats: [
        ...caveats,
        {
          code: "source_missing",
          detail: "No readable invoice lines, so nothing was audited.",
        },
      ],
    };

  const unmatched = awbs.filter((a) => !shop.has(a) && !conflicted.has(a));
  const unmatchedShare = unmatched.length / awbs.length;
  const withholdUnmatched =
    !input.shipments.length || unmatchedShare > config.unmatchedShareWithheld;
  if (!input.shipments.length)
    caveats.push({
      code: "source_missing",
      detail:
        "No shipment list was given. Only the invoice's own inconsistencies are reported.",
    });
  else if (withholdUnmatched)
    caveats.push({
      code: "source_conflict",
      detail: `${unmatched.length} of ${awbs.length} billed AWBs are not in the shipment list. The two files may cover different periods or accounts, so "not in list" is not reported.`,
    });

  const findings = new Map<string, BillFinding[]>();
  const add = (f: BillFinding) =>
    findings.set(f.awb, [...(findings.get(f.awb) ?? []), f]);
  const weightAbstained: WeightAbstention[] = [];
  let weightChecked = 0;
  let zoneUnresolved = 0;
  let zoneNoOvercharge = 0;
  let slabUnknown = false;
  /** One clean COD fee per AWB, for the invoice's internal consistency check. */
  const codSamples: {
    awb: string;
    line: number;
    fee: bigint;
    value: bigint;
  }[] = [];

  for (const awb of awbs) {
    const lines = byAwb.get(awb)!;
    // Identical lines for one AWB.
    const groups = new Map<string, InvoiceLine[]>();
    for (const l of lines)
      groups.set(lineKey(l), [...(groups.get(lineKey(l)) ?? []), l]);
    const distinct: InvoiceLine[] = [];
    for (const group of groups.values()) {
      distinct.push(group[0]);
      if (group.length < 2) continue;
      const each = lineTotal(group[0]);
      add({
        kind: "awb_billed_twice",
        awb,
        lines: group.map((l) => l.line),
        amountPaise:
          each === null ? null : (each * BigInt(group.length - 1)).toString(),
        amountBasis: "billed_charge",
        detail: `The same line appears ${group.length} times${each === null ? "" : ` (${rupees(each)} each)`}.`,
        evidence: {
          timesBilled: group.length,
          eachPaise: each?.toString() ?? null,
        },
        caveats: [],
      });
    }

    const forward = distinct.filter((l) => positive(l.freightPaise) !== null);
    if (forward.length > 1) {
      const freights = forward.map((l) => positive(l.freightPaise)!);
      const largest = freights.reduce((a, b) => (a > b ? a : b));
      const extra = freights.reduce((a, b) => a + b, 0n) - largest;
      add({
        kind: "forward_charged_twice",
        awb,
        lines: forward.map((l) => l.line),
        amountPaise: extra.toString(),
        amountBasis: "billed_charge",
        detail: `Forward freight is charged on ${forward.length} different lines; ${rupees(extra)} beyond the largest one.`,
        evidence: {
          forwardLines: forward.length,
          largestFreightPaise: largest.toString(),
        },
        caveats: [],
      });
    }

    const record = conflicted.has(awb) ? null : (shop.get(awb) ?? null);
    if (!record) {
      if (!conflicted.has(awb) && !withholdUnmatched) {
        const billed = sum(distinct.map(lineTotal));
        add({
          kind: "awb_not_in_list",
          awb,
          lines: lines.map((l) => l.line),
          amountPaise: billed?.toString() ?? null,
          amountBasis: "billed_charge",
          detail: `This AWB is billed${billed === null ? "" : ` (${rupees(billed)})`} but is not in our shipment list.`,
          evidence: { billedPaise: billed?.toString() ?? null },
          caveats: [],
        });
      }
      continue;
    }

    // RTO charged on a shipment the shop has as delivered.
    const rtoLines = distinct.filter(
      (l) => positive(l.rtoChargePaise) !== null,
    );
    if (rtoLines.length && record.status === "delivered") {
      const rto = sum(rtoLines.map((l) => big(l.rtoChargePaise)))!;
      add({
        kind: "rto_on_delivered",
        awb,
        lines: rtoLines.map((l) => l.line),
        amountPaise: rto.toString(),
        amountBasis: "billed_charge",
        detail: `An RTO charge of ${rupees(rto)} is billed, but our record shows this shipment as delivered.`,
        evidence: { rtoChargePaise: rto.toString(), ourStatus: "delivered" },
        caveats: [],
      });
    }

    // COD fee checks.
    const codLines = distinct.filter((l) => positive(l.codFeePaise) !== null);
    const codFee = sum(codLines.map((l) => big(l.codFeePaise)));
    const orderValue = positive(record.orderValuePaise);
    if (codFee !== null && record.paymentMode === "prepaid")
      add({
        kind: "cod_fee_on_prepaid",
        awb,
        lines: codLines.map((l) => l.line),
        amountPaise: codFee.toString(),
        amountBasis: "billed_charge",
        detail: `A COD fee of ${rupees(codFee)} is billed, but our record shows this order as prepaid.`,
        evidence: { codFeePaise: codFee.toString(), ourPaymentMode: "prepaid" },
        caveats: [],
      });
    else if (codFee !== null && record.paymentMode === "cod" && orderValue) {
      const expected = expectedCodFeePaise(rateCard, orderValue);
      if (expected !== null) {
        if (codFee > expected + tolerance)
          add({
            kind: "cod_fee_above_rate_card",
            awb,
            lines: codLines.map((l) => l.line),
            amountPaise: (codFee - expected).toString(),
            amountBasis: "rate_card_difference",
            detail: `COD fee billed ${rupees(codFee)}; the rate card gives ${rupees(expected)} on ${rupees(orderValue)} (${rateCard!.codFeeBps! / 100}%${rateCard!.codFeeMinPaise ? `, minimum ${rupees(BigInt(rateCard!.codFeeMinPaise))}` : ""}).`,
            evidence: {
              codFeePaise: codFee.toString(),
              rateCardFeePaise: expected.toString(),
              orderValuePaise: orderValue.toString(),
              rateCardBps: rateCard!.codFeeBps,
            },
            caveats: [],
          });
      } else if (codLines.length === 1)
        codSamples.push({
          awb,
          line: codLines[0].line,
          fee: codFee,
          value: orderValue,
        });
    }

    // Weight: charged against the larger of declared dead weight and volumetric weight.
    const weighed = distinct.filter((l) => l.chargedWeightGrams !== null);
    const heaviest = weighed.reduce<InvoiceLine | null>(
      (top, l) =>
        !top || l.chargedWeightGrams! > top.chargedWeightGrams! ? l : top,
      null,
    );
    if (!heaviest)
      weightAbstained.push({ awb, reason: "charged_weight_missing" });
    else if (record.deadWeightGrams === null)
      weightAbstained.push({ awb, reason: "declared_weight_missing" });
    else {
      const charged = heaviest.chargedWeightGrams!;
      const slabbed = (grams: number) =>
        slabWeightGrams(rateCard, grams) ?? grams;
      const allowance =
        slabWeightGrams(rateCard, 1) === null
          ? config.weightToleranceNoSlabGrams
          : config.weightToleranceGrams;
      if (charged <= slabbed(record.deadWeightGrams) + allowance)
        // At or under the dead weight: no overcharge whatever the volumetric weight is.
        weightChecked++;
      else if (
        record.lengthCm === null ||
        record.breadthCm === null ||
        record.heightCm === null
      )
        weightAbstained.push({ awb, reason: "dimensions_missing" });
      else if (!divisor)
        weightAbstained.push({ awb, reason: "volumetric_divisor_missing" });
      else {
        weightChecked++;
        const volumetric = volumetricGrams(record, divisor.cm3PerKg)!;
        const expected = Math.max(record.deadWeightGrams, volumetric);
        const billable = slabbed(expected);
        if (charged > billable + allowance) {
          const noSlab = slabWeightGrams(rateCard, expected) === null;
          if (noSlab) slabUnknown = true;
          const billedFreight = positive(heaviest.freightPaise);
          const shouldBe = expectedFreightPaise(
            rateCard,
            heaviest.zone,
            expected,
          );
          const over =
            billedFreight !== null && shouldBe !== null
              ? billedFreight - shouldBe
              : null;
          add({
            kind: "weight_overcharge",
            awb,
            lines: [heaviest.line],
            amountPaise: over !== null && over > 0n ? over.toString() : null,
            amountBasis:
              over !== null && over > 0n
                ? "rate_card_difference"
                : "not_computed_without_rate_card",
            detail: `Charged weight ${kg(charged)}; our record is ${kg(record.deadWeightGrams)} dead weight and ${kg(volumetric)} volumetric (${record.lengthCm} × ${record.breadthCm} × ${record.heightCm} cm ÷ ${divisor.cm3PerKg}), so ${kg(billable)} billable.`,
            evidence: {
              chargedWeightGrams: charged,
              deadWeightGrams: record.deadWeightGrams,
              volumetricWeightGrams: volumetric,
              expectedBillableGrams: billable,
              volumetricDivisor: divisor.cm3PerKg,
              volumetricDivisorSource: divisor.source,
            },
            caveats: noSlab
              ? [
                  {
                    code: "weight_slab_unknown",
                    detail:
                      "No billing weight slab was given, so the comparison is against the unrounded weight with a wider allowance.",
                  },
                ]
              : [],
          });
        }
      }
    }

    // Zone against the supplied zone table.
    if (zoneTable) {
      for (const l of distinct) {
        if (!l.zone) continue;
        const expectedZone = zoneFor(
          zoneTable,
          record.originPin,
          record.destinationPin,
        );
        if (!expectedZone) {
          zoneUnresolved++;
          break;
        }
        if (expectedZone === zoneKey(l.zone)) continue;
        const billedFreight = positive(l.freightPaise);
        const shouldBe = expectedFreightPaise(
          rateCard,
          expectedZone,
          l.chargedWeightGrams,
        );
        const over =
          billedFreight !== null && shouldBe !== null
            ? billedFreight - shouldBe
            : null;
        if (over !== null && over <= tolerance) {
          zoneNoOvercharge++;
          continue;
        }
        add({
          kind: "zone_mismatch",
          awb,
          lines: [l.line],
          amountPaise: over?.toString() ?? null,
          amountBasis:
            over !== null
              ? "rate_card_difference"
              : "not_computed_without_rate_card",
          detail: `Billed as zone ${zoneKey(l.zone)}; the zone table gives ${expectedZone} for ${record.originPin} to ${record.destinationPin}.`,
          evidence: {
            billedZone: zoneKey(l.zone),
            zoneTableZone: expectedZone,
            originPin: record.originPin,
            destinationPin: record.destinationPin,
          },
          caveats: [],
        });
      }
    }
  }

  // Without a rate card: a COD fee can only be compared with the same invoice. Under any
  // "percentage with a minimum" card the fee never falls as the value rises, so a fee
  // higher than several fees on equal-or-higher values is an internal inconsistency.
  for (const sample of codSamples) {
    const witnesses = codSamples.filter(
      (o) =>
        o.awb !== sample.awb &&
        o.value >= sample.value &&
        o.fee + tolerance < sample.fee,
    );
    if (witnesses.length < config.codInconsistencyMinWitnesses) continue;
    const highest = witnesses.reduce((a, b) => (a.fee > b.fee ? a : b));
    add({
      kind: "cod_fee_inconsistent",
      awb: sample.awb,
      lines: [sample.line],
      amountPaise: null,
      amountBasis: "not_computed_without_rate_card",
      detail: `COD fee ${rupees(sample.fee)} on ${rupees(sample.value)}; ${witnesses.length} shipments of equal or higher value on this invoice were charged less (the highest of them ${rupees(highest.fee)}).`,
      evidence: {
        codFeePaise: sample.fee.toString(),
        orderValuePaise: sample.value.toString(),
        lowerFeeShipments: witnesses.length,
        highestLowerFeePaise: highest.fee.toString(),
      },
      caveats: [],
    });
  }

  // What could not be checked, and why.
  if (!rateCard || rateCard.codFeeBps === null)
    checksNotRun.push({
      code: "rate_card_missing",
      detail:
        "No COD rate was given, so COD fees are only compared with each other on this invoice.",
    });
  if (!zoneTable)
    checksNotRun.push({
      code: "zone_table_missing",
      detail: "No zone table was given, so zones are not checked.",
    });
  if (!divisor)
    checksNotRun.push({
      code: "volumetric_divisor_missing",
      detail:
        "No volumetric divisor with a source was given, so charged weights above the dead weight cannot be judged.",
    });
  if (zoneUnresolved)
    caveats.push({
      code: "zone_unresolved",
      detail: `${zoneUnresolved} shipment(s) have a PIN pair the zone table does not settle; their zone is not checked.`,
    });
  if (zoneNoOvercharge)
    caveats.push({
      code: "zone_differs_no_overcharge",
      detail: `${zoneNoOvercharge} line(s) carry a different zone from the table but are not billed more because of it; they are not listed.`,
    });
  if (slabUnknown)
    caveats.push({
      code: "weight_slab_unknown",
      detail:
        "No billing weight slab was given; weight findings compare against unrounded weights.",
    });
  if (weightAbstained.length)
    caveats.push({
      code: "weights_missing",
      detail: `The weight check was not possible for ${weightAbstained.length} AWB(s) (missing charged weight, declared weight, dimensions or divisor). They are not counted as correct or as overcharged.`,
    });

  const disputes: DisputeCase[] = [...findings.keys()].sort().map((awb) => {
    const list = findings
      .get(awb)!
      .sort(
        (a, b) => FINDING_KINDS.indexOf(a.kind) - FINDING_KINDS.indexOf(b.kind),
      );
    const billedAll = sum(byAwb.get(awb)!.map(lineTotal));
    const known = sum(list.map((f) => big(f.amountPaise))) ?? 0n;
    const amount = billedAll !== null && known > billedAll ? billedAll : known;
    return {
      kind: "courier_bill_dispute",
      awb,
      ...proposalIdentity(
        "courier_bill_dispute",
        { courier: courierAccount, invoice: invoiceReference, awb },
        list.map((f) => [f.kind, f.amountPaise, f.lines, f.evidence]),
      ),
      billedPaise: billedAll?.toString() ?? null,
      findings: list,
      amountInQuestionPaise: amount.toString(),
      unknownAmountCount: list.filter((f) => f.amountPaise === null).length,
      authorizedActions: [],
    };
  });

  const all = disputes.flatMap((d) => d.findings);
  const totals = FINDING_KINDS.map((kind) => {
    const of = all.filter((f) => f.kind === kind);
    return {
      kind,
      count: of.length,
      amountPaise: (sum(of.map((f) => big(f.amountPaise))) ?? 0n).toString(),
      unknownAmountCount: of.filter((f) => f.amountPaise === null).length,
    };
  });
  const total = disputes.reduce(
    (n, d) => n + BigInt(d.amountInQuestionPaise),
    0n,
  );
  const unknownAmountCount = all.filter((f) => f.amountPaise === null).length;

  const shown = disputes.slice(0, config.maxNoteItems);
  const draftNote = disputes.length
    ? [
        `To: ${staffSlot("courier billing or account manager contact")}`,
        `Subject: Billing queries on invoice ${invoiceReference ?? staffSlot("invoice number")}`,
        "",
        "Hello,",
        `We checked invoice ${invoiceReference ?? staffSlot("invoice number")} against our shipment records and have queries on ${disputes.length} AWB(s). The amount in question is ${rupees(total)}${unknownAmountCount ? `, plus ${unknownAmountCount} item(s) where the amount is still to be worked out` : ""}.`,
        `Our account: ${staffSlot("account or client ID with the courier")}`,
        "",
        ...shown.flatMap((d, i) => [
          `${i + 1}. AWB ${d.awb}`,
          ...d.findings.map((f) => `   - ${NOTE_LABEL[f.kind]}. ${f.detail}`),
        ]),
        ...(disputes.length > shown.length
          ? [
              `…and ${disputes.length - shown.length} more AWB(s). ${staffSlot("attach the full list")}`,
            ]
          : []),
        "",
        "Please review these and share a credit note, or your working for each item.",
        staffSlot(
          "attach proof where you have it: weight and dimension photos, proof of delivery, order payment mode",
        ),
        `— ${staffSlot("your name and store name")}`,
      ].join("\n")
    : null;

  return {
    ...base,
    status: "audited",
    ...identity({
      disputes: disputes.map((d) => [d.awb, d.revision]),
      caveats: caveats.map((c) => c.code),
      checksNotRun: checksNotRun.map((c) => c.code),
    }),
    counts: {
      invoiceLines: input.invoice.length - invalidLines,
      billedAwbs: awbs.length,
      matchedAwbs: awbs.filter((a) => shop.has(a) || conflicted.has(a)).length,
      awbsInQuestion: disputes.length,
    },
    totals,
    amountInQuestionPaise: total.toString(),
    unknownAmountCount,
    disputes,
    weightCheck: {
      checked: weightChecked,
      abstained: weightAbstained,
      divisor,
    },
    checksNotRun,
    draftNote,
    caveats,
  };
}

// ---------------------------------------------------------------------------
// Stand-alone path: two CSV files in, audit out
// ---------------------------------------------------------------------------

export type CourierBillFilesResult =
  | {
      status: "needs_mapping" | "invalid_file";
      invoiceMapping: ColumnMapping | null;
      shipmentsMapping: ColumnMapping | null;
      audit: null;
      caveats: Caveat[];
      filesDispute: false;
      authorizedActions: [];
    }
  | {
      status: "audited" | "abstained";
      invoiceMapping: ColumnMapping;
      shipmentsMapping: ColumnMapping;
      audit: CourierBillAuditResult;
      caveats: Caveat[];
      filesDispute: false;
      authorizedActions: [];
    };

/**
 * The whole stand-alone flow: map columns, read both files, audit. When either file's
 * columns cannot be mapped with certainty it stops and returns the questions for staff.
 */
export function auditCourierBillFiles(input: {
  invoiceCsv: string;
  shipmentsCsv: string;
  invoiceMapping?: ColumnMappingOverrides;
  shipmentsMapping?: ColumnMappingOverrides;
  invoiceReference?: string | null;
  courierAccount?: string | null;
  rateCard?: CourierRateCard | null;
  zoneTable?: ZoneTable | null;
  config?: Partial<CourierBillAuditConfig>;
}): CourierBillFilesResult {
  const invoice = parseCourierInvoice(input.invoiceCsv, input.invoiceMapping);
  const shipments = parseShipmentList(
    input.shipmentsCsv,
    input.shipmentsMapping,
  );
  const tag = (file: string, list: Caveat[]) =>
    list.map((c) => ({ code: c.code, detail: `${file}: ${c.detail}` }));
  const caveats = [
    ...tag("Courier invoice", invoice.caveats),
    ...tag("Shipment list", shipments.caveats),
  ];
  if (invoice.status !== "parsed" || shipments.status !== "parsed")
    return {
      status:
        invoice.status === "invalid_file" || shipments.status === "invalid_file"
          ? "invalid_file"
          : "needs_mapping",
      invoiceMapping: invoice.mapping,
      shipmentsMapping: shipments.mapping,
      audit: null,
      caveats,
      filesDispute: false,
      authorizedActions: [],
    };
  for (const [file, parsed] of [
    ["Courier invoice", invoice],
    ["Shipment list", shipments],
  ] as const)
    for (const u of parsed.unreadable)
      caveats.push({
        code: "unverified",
        detail: `${file}: ${u.count} "${u.field}" cell(s) could not be read and are treated as unknown.`,
      });
  const audit = auditCourierBill({
    invoice: invoice.rows,
    shipments: shipments.rows,
    invoiceReference: input.invoiceReference,
    courierAccount: input.courierAccount,
    rateCard: input.rateCard,
    zoneTable: input.zoneTable,
    config: input.config,
  });
  return {
    status: audit.status,
    invoiceMapping: invoice.mapping!,
    shipmentsMapping: shipments.mapping!,
    audit,
    caveats,
    filesDispute: false,
    authorizedActions: [],
  };
}
