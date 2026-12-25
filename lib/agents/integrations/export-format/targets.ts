/**
 * Importer targets and the header synonym table for the Export Format agent.
 *
 * Targets are the columns of `csvHeaders` in lib/intelligence/cash-reconciliation/import-format.ts, in the same
 * order. Required flags and reasons for the courier allocation report and the bank statement reuse
 * scripts/cash-sample-check.ts (`courierFields`, `bankFields`) so both tools give the same answer.
 *
 * Synonyms are plausible aliases, NOT verified provider headers. docs/integrations/research/shiprocket-delhivery/
 * reports.md records that native Shiprocket and Delhivery report headers are unverified, and the Palitu sample
 * headers in scripts/research/fixtures/logistics/palitu-sample are invented. A person approves every mapping.
 */
import {
  csvHeaders,
  type ImportKind,
} from "../../../intelligence/cash-reconciliation/import-format";
import {
  bankFields,
  courierFields,
} from "../../../../scripts/cash-sample-check";

export type DeclaredKind =
  "bank_statement" | "courier_cod_remittance" | "courier_cod_allocation_report";
export const IMPORT_KIND: Record<DeclaredKind, ImportKind> = {
  bank_statement: "bank",
  courier_cod_remittance: "cod",
  courier_cod_allocation_report: "cod_allocations",
};

export type ValueShape = "id" | "amount" | "date" | "status" | "text";
export type TargetField = {
  /** Exact importer column name from csvHeaders. */
  field: string;
  required: boolean;
  shape: ValueShape;
  /** Filled from the accounts the person enters at import, never from a file column. */
  supplied: "bank" | "provider" | null;
  why: string;
  synonyms: string[];
};

const UTR = [
  "UTR",
  "UTR No",
  "UTR Number",
  "UTR Ref",
  "Bank Transaction ID",
  "Bank Reference",
  "Bank Ref No",
  "NEFT Reference",
  "Bank UTR",
];
const SETTLED_ON = [
  "Remittance Date",
  "Remitted Date",
  "Remitted On",
  "Processed Date",
  "Payout Date",
  "Settlement Date",
  "Remittance Processed Date",
  "Paid On",
];

const BANK: TargetField[] = [
  {
    field: "bank_account",
    required: true,
    shape: "text",
    supplied: "bank",
    why: "Entered at import: the bank account this statement belongs to",
    synonyms: [],
  },
  {
    field: "provider_account",
    required: true,
    shape: "text",
    supplied: "provider",
    why: "Entered at import: the courier or gateway account paying into it",
    synonyms: [],
  },
  {
    field: "statement_record",
    required: true,
    shape: "id",
    supplied: null,
    why: bankFields.statement_record,
    synonyms: [
      "Txn Ref No",
      "Transaction Reference",
      "Transaction ID",
      "Txn ID",
      "Tran ID",
      "Ref No",
      "Reference No",
      "Cheque/Ref No",
      "Chq/Ref No",
      "Chq No",
      "Cheque No",
      "Transaction Ref",
    ],
  },
  {
    field: "settlement_reference",
    required: false,
    shape: "id",
    supplied: null,
    why: bankFields.settlement_reference,
    synonyms: ["UTR", "UTR No", "UTR Number", "UTR Ref"],
  },
  {
    field: "booked_at",
    required: true,
    shape: "date",
    supplied: null,
    why: bankFields.booked_at,
    synonyms: [
      "Value Date",
      "Txn Date",
      "Transaction Date",
      "Tran Date",
      "Posting Date",
      "Date",
      "Value Dt",
    ],
  },
  {
    field: "credit_inr",
    required: true,
    shape: "amount",
    supplied: null,
    why: bankFields.credit_inr,
    synonyms: [
      "Credit",
      "Cr Amount",
      "Credit Amount",
      "Credit Amt",
      "Deposit",
      "Deposits",
      "Deposit Amt",
      "Cr",
    ],
  },
];

const COD: TargetField[] = [
  {
    field: "bank_account",
    required: true,
    shape: "text",
    supplied: "bank",
    why: "Entered at import: the bank account the courier pays into",
    synonyms: [],
  },
  {
    field: "courier_account",
    required: true,
    shape: "text",
    supplied: "provider",
    why: "Entered at import: the courier account this export came from",
    synonyms: [],
  },
  {
    field: "remittance_id",
    required: true,
    shape: "id",
    supplied: null,
    why: "Groups orders into one courier payout",
    synonyms: [
      "Remittance ID",
      "Remittance Number",
      "Remittance No",
      "CRF ID",
      "COD Remittance ID",
      "Batch ID",
    ],
  },
  {
    field: "settlement_reference",
    required: true,
    shape: "id",
    supplied: null,
    why: "UTR that the bank statement also shows",
    synonyms: UTR,
  },
  {
    field: "reported_at",
    required: true,
    shape: "date",
    supplied: null,
    why: "Date the courier reports the payout",
    synonyms: SETTLED_ON,
  },
  {
    field: "order_reference",
    required: true,
    shape: "id",
    supplied: null,
    why: "The order the collection belongs to",
    synonyms: [
      "Order ID",
      "Order Number",
      "Order No",
      "Channel Order ID",
      "Reference Number",
    ],
  },
  {
    field: "collected_inr",
    required: true,
    shape: "amount",
    supplied: null,
    why: "Cash collected for the order",
    synonyms: [
      "COD Amount",
      "Collected Amount",
      "Collected",
      "COD Collected",
      "Amount Collected",
      "COD Value",
    ],
  },
  {
    field: "deduction_inr",
    required: true,
    shape: "amount",
    supplied: null,
    why: "Courier fees deducted from the payout",
    synonyms: [
      "Deductions",
      "Deduction",
      "Deducted Amount",
      "COD Charges",
      "Freight Deduction",
      "Fees",
      "Charges",
    ],
  },
];

const ALLOCATION_SYNONYMS: Record<string, string[]> = {
  "Allocation ID": [
    "Payout ID",
    "Installment ID",
    "Allocation No",
    "Allocation Number",
  ],
  "AWB Number": [
    "AWB",
    "AWB No",
    "AWB Code",
    "Waybill",
    "Waybill Number",
    "Waybill No",
    "Airway Bill Number",
  ],
  "COD Amount": ["COD Value", "COD Order Value", "Order COD Amount"],
  "Collected Amount": ["Collected", "COD Collected", "Amount Collected"],
  "Awaiting Remittance": [
    "Balance With Courier",
    "Pending Remittance",
    "Remittance Pending",
    "Amount Awaiting Remittance",
  ],
  "Remittance Number": [
    "Remittance ID",
    "Remittance No",
    "CRF ID",
    "COD Remittance ID",
  ],
  Deductions: ["Deduction", "Deducted Amount"],
  "Remittance Amount": [
    "Payout Amount",
    "Remitted Amount",
    "Net Remittance",
    "Amount Remitted",
    "Net Payout",
  ],
  Status: ["Payout Status", "Remittance Status"],
  "Processed Date": SETTLED_ON.filter((s) => s !== "Processed Date"),
  "Bank Transaction ID": UTR.filter((s) => s !== "Bank Transaction ID"),
};
const ALLOCATION_SHAPE: Record<string, ValueShape> = {
  "Allocation ID": "id",
  "AWB Number": "id",
  "Remittance Number": "id",
  "Bank Transaction ID": "id",
  Status: "status",
  "Processed Date": "date",
};

const ALLOCATIONS: TargetField[] = csvHeaders.cod_allocations
  .split(",")
  .map((field) => ({
    field,
    required: courierFields[field].required,
    why: courierFields[field].why,
    shape: ALLOCATION_SHAPE[field] ?? "amount",
    supplied: null,
    synonyms: ALLOCATION_SYNONYMS[field] ?? [],
  }));

const TARGETS: Record<ImportKind, TargetField[]> = {
  bank: BANK,
  cod: COD,
  cod_allocations: ALLOCATIONS,
};

/** Targets for a declared kind, checked against the importer's header so a change there fails loudly here. */
export function targetsFor(kind: DeclaredKind): TargetField[] {
  const importKind = IMPORT_KIND[kind];
  const targets = TARGETS[importKind];
  if (targets.map((t) => t.field).join(",") !== csvHeaders[importKind])
    throw new Error(
      `Export Format targets for ${importKind} no longer match the importer header`,
    );
  return targets;
}

// Header normalisation: lower case, punctuation to spaces, currency unit words dropped, common abbreviations expanded.
const TOKEN_ALIAS: Record<string, string> = {
  number: "no",
  num: "no",
  nos: "no",
  txn: "transaction",
  tran: "transaction",
  trans: "transaction",
  amt: "amount",
  chq: "cheque",
  ref: "reference",
  cr: "credit",
  dr: "debit",
  dt: "date",
  id: "id",
};
const UNIT_TOKENS = new Set(["inr", "rs", "₹"]);

export function headerTokens(header: string): string[] {
  return header
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((t) => t && !UNIT_TOKENS.has(t))
    .map((t) => TOKEN_ALIAS[t] ?? t);
}
export const normaliseHeader = (header: string) =>
  headerTokens(header).join(" ");

export type HeaderMatch = {
  score: number;
  tier: "exact" | "synonym" | "partial";
  via: string;
} | null;

/**
 * Deterministic header match. exact: the importer's own column name (1.0). synonym: a listed alias (0.9).
 * partial: every token of a multi-word alias appears in the header, with at most two extra tokens (0.6).
 */
export function matchHeader(header: string, target: TargetField): HeaderMatch {
  if (target.supplied) return null;
  const h = normaliseHeader(header);
  if (!h) return null;
  if (h === normaliseHeader(target.field))
    return { score: 1, tier: "exact", via: target.field };
  for (const s of target.synonyms)
    if (h === normaliseHeader(s))
      return { score: 0.9, tier: "synonym", via: s };
  const tokens = new Set(headerTokens(header));
  for (const s of [target.field, ...target.synonyms]) {
    const want = headerTokens(s);
    if (
      want.length >= 2 &&
      want.every((t) => tokens.has(t)) &&
      tokens.size - want.length <= 2
    )
      return { score: 0.6, tier: "partial", via: s };
  }
  return null;
}

/** Personal columns by header: names of people, phones, emails, addresses and personal identifiers. */
const PERSONAL_TOKENS = new Set([
  "phone",
  "mobile",
  "whatsapp",
  "email",
  "mail",
  "address",
  "pincode",
  "zip",
  "postal",
  "pan",
  "aadhaar",
  "aadhar",
  "ifsc",
  "upi",
  "vpa",
  "landmark",
]);
const PERSON_ROLES = new Set([
  "customer",
  "consignee",
  "buyer",
  "receiver",
  "recipient",
  "beneficiary",
  "remitter",
  "payer",
  "payee",
  "holder",
  "first",
  "last",
  "full",
  "contact",
]);
export function personalHeader(header: string): string | null {
  const tokens = headerTokens(header);
  const t = new Set(tokens);
  const hit = tokens.find((x) => PERSONAL_TOKENS.has(x));
  if (hit) return hit;
  if (t.has("pin") && t.has("code")) return "pin code";
  if (t.has("account") && t.has("no")) return "account number";
  if (t.has("contact") && t.has("no")) return "contact number";
  if (
    t.has("name") &&
    (tokens.length === 1 || tokens.some((x) => PERSON_ROLES.has(x)))
  )
    return "person name";
  if (t.has("customer") || t.has("consignee")) return "customer detail";
  return null;
}

/** Free-text columns that often carry names even when the header does not say so (bank narration). */
const FREE_TEXT = new Set([
  "narration",
  "description",
  "particulars",
  "remarks",
  "remark",
  "details",
  "comment",
  "comments",
  "note",
  "notes",
]);
export const freeTextHeader = (header: string) =>
  headerTokens(header).some((t) => FREE_TEXT.has(t));

/** Status words the allocation importer accepts after translation. Anything else is left for the importer to refuse. */
export const STATUS_WORDS: Record<string, "Completed" | "Pending"> = {
  paid: "Completed",
  completed: "Completed",
  complete: "Completed",
  remitted: "Completed",
  success: "Completed",
  successful: "Completed",
  settled: "Completed",
  credited: "Completed",
  pending: "Pending",
  scheduled: "Pending",
  processing: "Pending",
  initiated: "Pending",
  "in process": "Pending",
  awaiting: "Pending",
};
