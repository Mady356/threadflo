/**
 * Razorpay REST v1 (adapter razorpay.research 0.2.0) to canonical records.
 * A payment is not an order. A refund is its own record, never a negative payment.
 * A gateway settlement is not a bank receipt: bank_receipt_verified stays "not_verified".
 * Amounts arrive in integer minor units and stay that way.
 */
import { present } from "../canonical/presence";
import { emitter, epochSecondsToIso, field, obj, scalarText, type Normalizer, type Obj, type SourceEvidence } from "./common";

const ID = "razorpay.v1";
const VERSION = "1.0.0";

const text = (o: Obj, key: string) => scalarText(o[key] ?? null);
const ref = (role: string, externalId: string | null, semanticsEstablished = true) =>
  externalId ? [{ role, externalId, semanticsEstablished }] : [];

/** Razorpay's own lifecycle words, reduced to the stages reports need. Unknown words stay unknown. */
function captureStage(p: Obj): string {
  const status = text(p, "status");
  if (status === "failed") return "failed";
  if (p.captured === true || status === "captured" || status === "refunded") return "captured";
  if (status === "authorized") return "authorized";
  if (status === "created") return "created";
  return "unknown";
}

function base(source: SourceEvidence, kind: string, normalizedAt: string) {
  const e = emitter(source, { id: `${ID}.${kind}`, version: VERSION }, normalizedAt);
  const p = obj(source.payload);
  if (!p) e.issue("$", "payload_not_object");
  return { e, p };
}

function payment(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = base(source, source.objectType, normalizedAt);
  if (!p) return e.done();
  const id = text(p, "id");
  if (source.objectType === "payment" && id !== source.nativeId) { e.issue("id", "payload_id_differs_from_native_id"); return e.done(); }
  const currency = text(p, "currency");
  const shopifyOrder = scalarText(obj(p.notes)?.shopify_order_id ?? null);
  e.emit("payment", source.objectType, { scope: "account", externalId: source.nativeId }, {
    occurredAt: epochSecondsToIso(p.created_at),
    currency,
    // The captured amount is what the buyer paid. Whether tax sits inside it is the order's business.
    financialBasis: "unknown",
    referencedKeys: [
      ...ref("razorpay_payment", id),
      ...ref("razorpay_order", text(p, "order_id")),
      ...ref("razorpay_invoice", text(p, "invoice_id")),
      // A note the merchant's integration wrote. A claim until a rule proves its scope.
      ...ref("shopify_order", shopifyOrder, false),
    ],
    money: {
      amount: e.money(field(p, "amount"), currency, "gross", "amount", true),
      amount_refunded: e.money(field(p, "amount_refunded"), currency, "gross", "amount_refunded", true),
      // Razorpay's fee includes the GST on that fee; tax is the GST part.
      fee: e.money(field(p, "fee"), currency, "fee", "fee", true),
      fee_tax: e.money(field(p, "tax"), currency, "tax", "tax", true),
    },
    attributes: {
      payment_status: e.text(field(p, "status")),
      capture_stage: present(captureStage(p)),
      captured: e.text(field(p, "captured")),
      method: e.text(field(p, "method")),
      refund_status: e.text(field(p, "refund_status")),
      error_code: e.text(field(p, "error_code")),
      error_reason: e.text(field(p, "error_reason")),
    },
  });
  return e.done();
}

function refund(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = base(source, "refund", normalizedAt);
  if (!p) return e.done();
  const currency = text(p, "currency");
  e.emit("refund", "refund", { scope: "account", externalId: source.nativeId }, {
    occurredAt: epochSecondsToIso(p.created_at), currency, financialBasis: "unknown",
    referencedKeys: ref("razorpay_payment", text(p, "payment_id")),
    money: { amount: e.money(field(p, "amount"), currency, "gross", "amount", true) },
    attributes: { refund_status: e.text(field(p, "status")), refund_source: present("payment_gateway") },
  });
  return e.done();
}

function settlement(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = base(source, "settlement", normalizedAt);
  if (!p) return e.done();
  const currency = text(p, "currency");
  const utr = field(p, "utr");
  e.emit("settlement", "settlement", { scope: "account", externalId: source.nativeId }, {
    occurredAt: epochSecondsToIso(p.created_at), currency, financialBasis: "not_applicable",
    money: {
      amount: e.money(field(p, "amount"), currency, "net", "amount", true),
      fees: e.money(field(p, "fees"), currency, "fee", "fees", true),
      fee_tax: e.money(field(p, "tax"), currency, "tax", "tax", true),
    },
    attributes: {
      settlement_status: e.text(field(p, "status")),
      // The UTR is a bank reference the gateway reports. It is not proof the bank received the money.
      bank_reference_reported: utr.state === "value" ? present("true") : utr.state === "withheld" ? { state: "withheld" } : present("false"),
      bank_receipt_verified: present("not_verified"),
    },
  });
  return e.done();
}

function settlementEntry(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = base(source, "settlement_entry", normalizedAt);
  if (!p) return e.done();
  const currency = text(p, "currency");
  e.emit("settlement_allocation", "settlement_entry", { scope: "account", externalId: source.nativeId }, {
    occurredAt: epochSecondsToIso(p.created_at), currency, financialBasis: "not_applicable",
    referencedKeys: [
      ...ref("razorpay_settlement", text(p, "settlement_id")),
      ...ref("razorpay_payment", text(p, "payment_id")),
      ...ref("razorpay_refund", text(p, "refund_id")),
      ...ref("razorpay_dispute", text(p, "dispute_id")),
      ...ref("razorpay_order", text(p, "order_id")),
    ],
    money: {
      amount: e.money(field(p, "amount"), currency, "gross", "amount", true),
      credit: e.money(field(p, "credit"), currency, "gross", "credit", true),
      debit: e.money(field(p, "debit"), currency, "gross", "debit", true),
      fee: e.money(field(p, "fee"), currency, "fee", "fee", true),
      fee_tax: e.money(field(p, "tax"), currency, "tax", "tax", true),
    },
    attributes: {
      entry_type: e.text(field(p, "type")), entity_id: e.text(field(p, "entity_id")),
      settled: e.text(field(p, "settled")), on_hold: e.text(field(p, "on_hold")),
      settled_at: e.text(field(p, "settled_at")), credit_type: e.text(field(p, "credit_type")),
    },
  });
  return e.done();
}

function noKind(kind: string) {
  return (source: SourceEvidence, normalizedAt: string) => {
    const e = emitter(source, { id: `${ID}.${kind}`, version: VERSION }, normalizedAt);
    e.issue("$", `no_canonical_kind:${kind}`);
    return e.done();
  };
}

const handlers: Record<string, (source: SourceEvidence, normalizedAt: string) => ReturnType<typeof payment>> = {
  payment, qr_payment: payment, refund, settlement, settlement_entry: settlementEntry,
  order: noKind("payment_order"), dispute: noKind("dispute"), payment_link: noKind("payment_link"),
  qr: noKind("qr_code"), invoice: noKind("gateway_invoice"), subscription: noKind("subscription"),
};

export const razorpayNormalizers: Normalizer[] = Object.entries(handlers).map(([objectType, run]) => ({
  id: `${ID}.${objectType}`, version: VERSION, provider: "razorpay", objectTypes: [objectType], normalize: run,
}));
