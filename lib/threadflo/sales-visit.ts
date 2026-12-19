import {
  calculate,
  number,
  validateVoucher,
  type VoucherDocument,
  type VoucherLine,
} from "./voucher-config";
import {saleLineMergeKey} from './sales-variant';

export const VISIT_OPTIONS = {
  buyingFor: ["Self", "Daughter", "Other family", "Unknown / not shared"],
  occasion: ["Wedding", "Festival", "Everyday", "Gift", "Other", "Didn't say", "Wholesale stock"],
} as const;
export type SalePayment = {
  id: string;
  mode: "Cash" | "UPI" | "Card" | "Bank transfer";
  amount: number;
  reference?: string;
};
export type SalesVisit = {
  id: string;
  revision: number;
  status: "active" | "confirmed" | "no_purchase" | "discarded";
  createdAt: string;
  updatedAt: string;
  operator: string;
  document: VoucherDocument;
  context: {
    buyingFor: string;
    age: string;
    occasion: string;
    budget: string;
    note?: string;
  };
  reactions: Record<string, "like" | "pass">;
  activity?: {id:string;kind:'viewed'|'saved'|'unsaved'|'cart_added';productId:string;at:string}[];
  reactionReasons?: Record<string, string>;
  requests: { id: string; text: string }[];
  filters: import('./catalogue-filters').CatalogueFacets & {
    query: string;
    category: string;
    occasion: string;
    liked: boolean;
    maxPrice: string;
  };
  view: "items" | "bill";
  scroll: number;
  payments: SalePayment[];
  credits?: {id:string;kind:'return'|'adjustment'|'advance';amount:number}[];
  advanceAllocations?: {id:string;amount:number}[];
  noPurchaseReason: string;
  exchange?: {
    residual?: 'Store credit'|'Refund';
    sourceId: string;
    sourceRevision: number;
    location: string;
    value: number;
    lines: {
      id: string;
      quantity: number;
      condition: string;
      disposition: string;
      checked?: boolean;
    }[];
  };
};
export type VisitRecord = {
  adjusted?: number;
  balance_due?: number;
  /** The source was read through the atomic unpaid-balance-first return protocol. */
  returnAllocationVersion?: 1;
  remainingLineBasis?: import("./sales-finance").RemainingLineBasis[];
  amountCorrections?: {id:string;reference:string;amount:number;balanceReduction?:number;balanceAfter?:number|null;date:string;reason:string;settlement:string;snapshot?:import("./sales-finance").AmountCorrectionPreview}[];
  lifecycle?: "In progress" | "Completed";
  invoice_number?: string;
  id: string;
  revision: number;
  status: SalesVisit["status"];
  document: SalesVisit;
  sale_id: string | null;
  customer_id?: string | null;
  updated_at: string;
  created_at: string;
  total: number;
  paid: number;
  returned: number;
  fulfilled: boolean;
  receipts?: Receipt[];
  collections?: CollectionDocument[];
  collectionDocumentsAvailable?: boolean;
  returnDocuments?: import("./sales-return-documents").SalesReturnDocument[];
  returnDocumentsAvailable?: boolean;
  returnDocumentsNext?: number | null;
  exchangeLinks?: import("./sales-exchange-links").SalesExchangeLink[];
  exchangeLinksAvailable?: boolean;
  exchangeLinksNext?: number | null;
  credits?: {event_id:string;amount:number|string;line_id?:string}[];
  lines?: FulfilmentLine[];
  events?: { kind: string; created_at: string }[];
};
export type CollectionDocument = {
  event_id: string;
  reference: string;
  accounting_date: string;
  amount: number;
  due_before: number;
  due_after: number;
  actual_received_total: number;
  created_at: string;
  snapshot: {
    invoice: string | null;
    customer: string | null;
    customerPhone?: string | null;
    issuer?: string;
    recordedBy?: string;
    locationId: string;
    location: string;
    methods: {mode: string; amount: number; reference: string}[];
    verification: "staff_recorded";
    /** Prospective source identity, absent on older collection documents. */
    origin?: "invoice_issue";
  };
};
export type Receipt = {
  id: string;
  event_id?: string;
  amount: number;
  mode: string;
  status: string;
  created_at: string;
};
export type FulfilmentLine = {
  id: string;
  snapshot: VoucherLine;
  quantity: number;
  handed: number;
  returned: number;
  total: number;
  task_id: string | null;
  production_job_id?: string | null;
  alterationStatus?: string | null;
  readiness?: "Awaiting work" | "Being worked on" | "Ready";
};
export const cents = (v: unknown) => Math.round(number(v) * 100);
export const cash = (v: unknown) => cents(v) / 100;
export function visitTotals(visit: SalesVisit) {
  const doc = visit.document;
  return calculate(
    {
      ...doc,
      h: {
        ...doc.h,
        other_ch:
          number(doc.h.other_ch) +
          doc.lines.reduce((sum, l) => sum + number(l.serviceCharge), 0),
      },
    },
    doc.h.tax_treatment === "igst",
  );
}
export function meaningfulVisit(v: SalesVisit) {
  return Boolean(
    v.document.lines.length ||
    v.exchange ||
    v.document.h.party ||
    Object.values(v.context).some(Boolean) ||
    Object.keys(v.reactions).length ||
    v.requests.length ||
    v.filters.query,
  );
}
export function visitLabel(v: SalesVisit) {
  return String(
    v.document.h.draft_name || v.document.h.customer_name ||
      `Walk-in · ${new Date(v.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} · ${v.operator}`,
  );
}
export function validateVisit(v: SalesVisit, complete = false) {
  if (
    !v ||
    v.document?.form !== "si" ||
    !Array.isArray(v.document.lines) ||
    v.document.lines.length > 150 ||
    !v.context ||
    !v.filters ||
    !Array.isArray(v.payments) ||
    !Array.isArray(v.requests)
  )
    throw Error("Invalid sales visit");
  if (complete) {
    if(v.document.lines.some(l=>l.priceKnown===false))throw Error("A selected receipt has no selling price. An authorised manager must set this invoice's price before issue.");
    const errors = validateVoucher(v.document);
    if (errors.length) throw Error(errors.join(" "));
    if (v.document.lines.some((l) => number(l.qty) <= 0 || !l.name.trim()))
      throw Error("Every bill line needs a name and positive quantity.");
  }
  for (const p of v.payments)
    if (
      !["Cash", "UPI", "Card", "Bank transfer"].includes(p.mode) ||
      !Number.isFinite(p.amount) ||
      p.amount < 0
    )
      throw Error("Enter a valid payment amount.");
}
export function paymentAllocation(payments: SalePayment[], remainder: number) {
  if (
    !Number.isFinite(remainder) ||
    remainder < 0 ||
    payments.some(
      (p) =>
        !["Cash", "UPI", "Card", "Bank transfer"].includes(p.mode) ||
        !Number.isFinite(p.amount) ||
        p.amount < 0,
    )
  )
    throw Error("Enter valid payment amounts.");
  let left = cents(remainder);
  const allocations = payments.map((p) => {
    const tendered = cents(p.amount);
    if (p.mode !== "Cash" && tendered > left)
      throw Error("Non-cash receipts cannot exceed the remaining amount.");
    const amount = Math.min(left, tendered);
    left -= amount;
    return {
      ...p,
      amount: amount / 100,
      tendered: tendered / 100,
      change: (tendered - amount) / 100,
    };
  });
  return {
    allocations,
    remaining: left / 100,
    paid: (cents(remainder) - left) / 100,
  };
}
function existingPiece(v:SalesVisit,line:VoucherLine){return v.document.lines.some(l=>l.stockId===line.stockId || Boolean(line.stockBarcode)&&l.stockBarcode===line.stockBarcode);}
export function addSaleLine(v: SalesVisit, line: VoucherLine, unique = false): VoucherLine {
  const matching = v.document.lines.filter((l) => l.pid === line.pid && l.unit === line.unit);
  if (line.stockId && existingPiece(v,line)) throw Error("This piece is already in the cart.");
  if (matching.length && unique && !line.stockId)
    throw Error("This uniquely tracked piece is already on the bill.");
  const added: VoucherLine = {...line,
    handover: line.handover || String(v.document.h.defaultHandover || "Take now"),
    handoverExplicit: line.handoverExplicit ?? false};
  const key = saleLineMergeKey(added);
  const existing = v.document.lines.find(
    (l) => saleLineMergeKey(l) === key && !l.service && !l.reference && !line.service && !line.reference && !l.stockId && !line.stockId,
  );
  if (existing) { existing.qty = number(existing.qty) + 1; return existing; }
  v.document.lines.push(added);
  return added;
}
export function setReaction(
  v: SalesVisit,
  pid: string,
  reaction: "like" | "pass",
) {
  if (v.reactions[pid] === reaction) delete v.reactions[pid];
  else v.reactions[pid] = reaction;
}

/** Explicit interactions only; rendering a catalogue records no customer interest. */
export function retailVisitEvent(visit:SalesVisit,kind:NonNullable<SalesVisit['activity']>[number]['kind'],productId:string){visit.activity=[...(visit.activity||[]),{id:crypto.randomUUID(),kind,productId,at:new Date().toISOString()}].slice(-1000);}
