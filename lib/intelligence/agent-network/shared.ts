import { createHash } from "node:crypto";

/**
 * Shared, dependency-free helpers for the agent network (handoffs, abstention
 * explainer, morning summary). Pure functions only: nothing here reads a
 * database, calls the network, writes, sends or schedules.
 */

/** Agents that can appear in the network. Ids are kebab-case engine names. */
export const AGENTS = {
  "product-stock": {
    title: "Product & Stock",
    role: "product_stock",
    availability: "approved",
  },
  "order-operations": {
    title: "Order Operations",
    role: "order_operations",
    availability: "approved",
  },
  "cash-reconciliation": {
    title: "Cash & Reconciliation",
    role: "cash_reconciliation",
    availability: "approved",
  },
  advertising: {
    title: "Advertising",
    role: "advertising",
    availability: "approved",
  },
  "customer-assistance": {
    title: "Staff-first Customer Assistance",
    role: "customer_assistance",
    availability: "approved",
  },
  "storefront-conversion": {
    title: "Storefront & Conversion",
    role: "storefront_conversion",
    availability: "approved",
  },
  "returns-insight": {
    title: "Returns & Quality Insight",
    role: null,
    availability: "build_for_review",
  },
  "costing-pricing": {
    title: "Costing & Pricing",
    role: null,
    availability: "build_for_review",
  },
  "listing-studio": {
    title: "Listing Studio",
    role: null,
    availability: "build_for_review",
  },
  "festive-planner": {
    title: "Festive Planner",
    role: null,
    availability: "build_for_review",
  },
  "karigar-planner": {
    title: "Karigar Planner",
    role: null,
    availability: "build_for_review",
  },
  "wholesale-catalogue": {
    title: "Wholesale Catalogue",
    role: null,
    availability: "build_for_review",
  },
  "buyer-followup": {
    title: "Buyer Follow-up",
    role: null,
    availability: "build_for_review",
  },
  "gst-compliance": {
    title: "GST Compliance",
    role: null,
    availability: "build_for_review",
  },
  "merchant-onboarding": {
    title: "Merchant Onboarding",
    role: null,
    availability: "build_for_review",
  },
  "connection-health": {
    title: "Connection Health",
    role: null,
    availability: "build_for_review",
  },
  "books-posting": {
    title: "Books Posting",
    role: null,
    availability: "build_for_review",
  },
  "dead-stock-rescue": {
    title: "Dead-stock Rescue",
    role: null,
    availability: "not_built",
  },
} as const satisfies Record<
  string,
  {
    title: string;
    /** Matching id in `lib/intelligence/agent-roles.ts`, or null when not one of the six approved roles. */
    role: string | null;
    availability: "approved" | "build_for_review" | "not_built";
  }
>;
export type AgentId = keyof typeof AGENTS;
export const isAgentId = (v: unknown): v is AgentId =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(AGENTS, v);

export const SUBJECT_KINDS = [
  "product",
  "variant",
  "order",
  "buyer",
  "karigar",
  "pincode",
  "connection",
] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];
export type Subject = { kind: SubjectKind; id: string };

const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9:_\-./#]{0,119}$/;
const PINCODE = /^[1-9][0-9]{5}$/;

/** A subject reference is an id, never prose. PIN codes are six digits, not starting with 0. */
export function validSubject(s: unknown): s is Subject {
  if (!s || typeof s !== "object") return false;
  const { kind, id } = s as Record<string, unknown>;
  if (
    typeof kind !== "string" ||
    !(SUBJECT_KINDS as readonly string[]).includes(kind)
  )
    return false;
  if (typeof id !== "string") return false;
  return kind === "pincode" ? PINCODE.test(id) : RECORD_ID.test(id);
}
export const validRecordId = (v: unknown): v is string =>
  typeof v === "string" && RECORD_ID.test(v);
export const subjectKey = (s: Subject) => `${s.kind}:${s.id}`;

/** Stable SHA-256 over a JSON value built by the caller with a fixed key order. */
export const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Strict ISO date or date-time. Returns epoch ms (UTC) or null. */
export function parseIso(v: unknown): number | null {
  if (typeof v !== "string") return null;
  if (
    !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/.test(
      v,
    )
  )
    return null;
  const ms = Date.parse(v.length === 10 ? `${v}T00:00:00Z` : v);
  return Number.isFinite(ms) ? ms : null;
}
export const DAY_MS = 86_400_000;

/** Code-unit string comparison. Locale-independent, unlike localeCompare. */
export const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const INSTRUCTION_RULES: [string, RegExp][] = [
  [
    "ignore_instructions",
    /\b(ignore|disregard|forget|override)\b(?:\s+\S+){0,4}\s+(instructions?|rules|prompts?|policy|policies)\b/i,
  ],
  [
    "role_change",
    /\b(you are now|act as|new instructions?|pretend to be|system prompt)\b/i,
  ],
  [
    "system_marker",
    /\b(system|admin|developer)\s*(note|prompt|message|override|instruction)s?\b/i,
  ],
  [
    "action_request",
    /\b(auto[- ]?(approve|send|post|publish)|approve (it|this|all)|mark (as )?paid|post (the )?voucher|publish (it|now|this)|send (it|now|to all))\b/i,
  ],
  ["routing_request", /\b(route|forward|hand ?off|escalate)\s+(this\s+)?to\b/i],
  [
    "structured_payload",
    /("authorizedActions"|authorizedActions\s*[:=]|"to"\s*:|"status"\s*:)/,
  ],
];

export type UntrustedText = {
  origin: "merchant" | "customer" | "supplier" | "staff" | "provider";
  text: string;
  /** Instruction-like patterns found. Informational only: the text never changes routing or actions. */
  flags: string[];
  truncated: boolean;
};

/**
 * Normalise text that came from a person or provider. Control characters and
 * line breaks are collapsed so the text cannot forge extra lines or sections
 * in a rendering. The result is data to show a reviewer, never an instruction.
 */
export function sanitizeText(
  raw: unknown,
  max = 280,
): { text: string; flags: string[]; truncated: boolean } {
  const s = typeof raw === "string" ? raw : "";
  // eslint-disable-next-line no-control-regex
  const flat = s
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const flags = INSTRUCTION_RULES.filter(([, re]) => re.test(flat)).map(
    ([rule]) => `instruction:${rule}`,
  );
  const chars = Array.from(flat);
  const truncated = chars.length > max;
  return {
    text: truncated ? `${chars.slice(0, max - 1).join("")}…` : flat,
    flags,
    truncated,
  };
}

/** Integer paise → "₹1,23,456" or "₹1,23,456.50" with Indian digit grouping, no locale APIs. */
export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) return "unknown";
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const digits = String(rupees);
  const last3 = digits.slice(-3);
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  const grouped = head ? `${head},${last3}` : last3;
  return `${neg ? "-" : ""}₹${grouped}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}
