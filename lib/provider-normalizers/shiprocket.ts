/**
 * Shiprocket external API v1 (adapters shiprocket / synthetic.shiprocket 0.2.0) to canonical records.
 * Booking, dispatch, attempted delivery, delivery, RTO, return and cancellation stay distinct stages.
 * Freight, fees and COD remittance are mapped only when the payload states them; absence is never zero.
 * Shiprocket timestamps are local strings without a zone. They are kept as text, not converted to UTC.
 */
import { present } from "../canonical/presence";
import { emitter, field, nodes, obj, scalarText, type Emitter, type Normalizer, type Obj, type SourceEvidence } from "./common";

const ID = "shiprocket.v1";
const VERSION = "1.0.0";
// Shiprocket's external API documents domestic INR amounts and sends no currency field.
// Recorded on every record as an assumption; coordination item C3 with Agent 2.
const CURRENCY = "INR";

const text = (o: Obj, key: string) => scalarText(o[key] ?? null);
const ref = (role: string, externalId: string | null, semanticsEstablished = true) =>
  externalId ? [{ role, externalId, semanticsEstablished }] : [];

export type ShipmentStage = "booked" | "dispatched" | "delivery_attempted" | "delivered" | "rto" | "return" | "cancelled" | "unknown";

/** Reduce Shiprocket's status words to stages. Anything not listed stays unknown. */
export function shipmentStage(status: string | null, flags: { isRto?: boolean; isReturn?: boolean } = {}): ShipmentStage {
  const s = (status ?? "").toUpperCase().trim();
  if (flags.isRto || s.startsWith("RTO")) return "rto";
  if (flags.isReturn || s.startsWith("RETURN")) return "return";
  if (s === "CANCELED" || s === "CANCELLED" || s === "CANCELLATION REQUESTED") return "cancelled";
  if (s === "DELIVERED") return "delivered";
  if (["UNDELIVERED", "NDR", "UD", "DELIVERY FAILED"].includes(s)) return "delivery_attempted";
  if (["PICKED UP", "IN TRANSIT", "SHIPPED", "OUT FOR DELIVERY", "REACHED AT DESTINATION HUB", "PU", "IT", "OFD"].includes(s)) return "dispatched";
  if (["NEW", "AWB ASSIGNED", "PICKUP SCHEDULED", "PICKUP GENERATED", "READY TO SHIP", "MANIFEST GENERATED"].includes(s)) return "booked";
  if (s === "DL") return "delivered";
  return "unknown";
}

/** Outcome for RTO-rate calculators: only terminal stages count. */
const outcome = (stage: ShipmentStage) => (stage === "delivered" ? "delivered" : stage === "rto" ? "rto" : stage === "unknown" ? "unknown" : "in_transit");

const assumed = { currency_basis: present("provider_documented_inr_no_currency_field") };
const inr = (e: Emitter, o: Obj, key: string, basis: "gross" | "fee" | "tax") => e.money(field(o, key), CURRENCY, basis, key);

function start(source: SourceEvidence, kind: string, normalizedAt: string) {
  const e = emitter(source, { id: `${ID}.${kind}`, version: VERSION }, normalizedAt);
  const p = obj(source.payload);
  if (!p) e.issue("$", "payload_not_object");
  return { e, p };
}

function shipment(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = start(source, "shipment", normalizedAt);
  if (!p) return e.done();
  const stage = shipmentStage(text(p, "status"), { isRto: p.is_rto === true, isReturn: p.is_return === true });
  const shipmentId = source.nativeId;
  const cod = (text(p, "payment_method") ?? "").toUpperCase() === "COD";
  e.emit("shipment", "shipment", { scope: "account", externalId: shipmentId }, {
    currency: CURRENCY, financialBasis: "unknown",
    referencedKeys: [
      ...ref("shiprocket_order", text(p, "order_id")),
      ...ref("awb", text(p, "awb")),
      ...ref("forward_shipment", text(p, "forward_shipment_id")),
      // The channel's order id, as Shiprocket copied it. Scope (which shop) is not stated.
      ...ref("channel_order", text(p, "channel_order_id"), false),
    ],
    money: {
      freight: inr(e, p, "freight_charges", "fee"),
      cod_charges: inr(e, p, "cod_charges", "fee"),
      rto_charges: inr(e, p, "rto_charges", "fee"),
      charges_tax: inr(e, p, "tax", "tax"),
      cod_amount: cod ? inr(e, p, "cod_amount", "gross") : { state: "not_applicable" },
    },
    attributes: {
      ...assumed,
      shipment_status: e.text(field(p, "status")),
      stage: present(stage),
      delivery_outcome: present(outcome(stage)),
      courier: e.text(field(p, "courier")),
      courier_id: e.text(field(p, "courier_id")),
      payment_method: e.text(field(p, "payment_method")),
      awb: e.text(field(p, "awb")),
      delivered_at_local: e.text(field(p, "delivered_date")),
      shipped_at_local: e.text(field(p, "pickup_date")),
      // Shiprocket's shipment API does not report COD remittance. Separate authorized evidence is required.
      cod_remittance: cod ? present("not_reported_by_dataset") : { state: "not_applicable" },
      items: nodes(p.products) ? present(JSON.stringify(nodes(p.products)!.map((x) => ({ sku: x.sku ?? x.channel_sku ?? null, quantity: x.quantity ?? null })))) : { state: "missing" },
    },
  });
  if (stage === "rto") {
    e.emit("return_record", "rto_observation", { scope: "parent", parentKey: shipmentId, externalId: "rto" }, {
      currency: CURRENCY, financialBasis: "not_applicable",
      referencedKeys: ref("shipment", shipmentId),
      money: { rto_charges: inr(e, p, "rto_charges", "fee") },
      attributes: { ...assumed, return_type: present("rto"), shipment_status: e.text(field(p, "status")), saleable: present("unknown") },
    });
  }
  return e.done();
}

function order(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = start(source, "order", normalizedAt);
  if (!p) return e.done();
  e.emit("commerce_order", "order", { scope: "account", externalId: source.nativeId }, {
    currency: CURRENCY, financialBasis: "unknown",
    referencedKeys: [...ref("channel_order", text(p, "channel_order_id"), false), ...ref("channel", text(p, "channel_id")), ...ref("original_order", text(p, "existing_order_id"))],
    money: { total: inr(e, p, "total", "gross"), sub_total: inr(e, p, "sub_total", "gross") },
    attributes: {
      ...assumed,
      // A shipping aggregator's copy of a channel order. Never a sales total on its own.
      order_role: present("shipping_aggregator_order"),
      payment_method: e.text(field(p, "payment_method")),
      order_status: e.text(field(p, "status")),
      shipment_count: nodes(p.shipments) ? present(String(nodes(p.shipments)!.length)) : { state: "missing" },
    },
  });
  return e.done();
}

function returnOrder(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = start(source, "return_order", normalizedAt);
  if (!p) return e.done();
  e.emit("return_record", "return_order", { scope: "account", externalId: source.nativeId }, {
    currency: CURRENCY, financialBasis: "not_applicable",
    referencedKeys: [...ref("original_order", text(p, "existing_order_id")), ...ref("channel_order", text(p, "channel_order_id"), false)],
    attributes: { ...assumed, return_type: present("customer_return"), return_status: e.text(field(p, "status")), saleable: present("unknown") },
  });
  return e.done();
}

function tracking(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = start(source, "tracking", normalizedAt);
  if (!p) return e.done();
  const data = obj(p.tracking_data);
  const scans = nodes(data?.shipment_track_activities);
  if (!scans) { e.issue("tracking_data", data && text(data, "error") ? "tracking_unavailable" : "scans_missing"); return e.done(); }
  const seen = new Map<string, number>();
  for (const scan of scans) {
    const material = [text(scan, "date"), text(scan, "status"), text(scan, "sr-status")];
    const key = JSON.stringify(material);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    // Scans have no provider id. Content plus occurrence keeps repeated scans distinct without inventing ids.
    e.emit("tracking_event", "tracking_scan", { scope: "parent", parentKey: source.nativeId, externalId: JSON.stringify([...material, occurrence]) }, {
      financialBasis: "not_applicable",
      referencedKeys: ref("shipment", source.nativeId),
      attributes: {
        scan_status: e.text(field(scan, "status")),
        stage: present(shipmentStage(text(scan, "status"))),
        activity_claim: e.text(field(scan, "activity")),
        scanned_at_local: e.text(field(scan, "date")),
      },
    });
  }
  return e.done();
}

function ndr(source: SourceEvidence, normalizedAt: string) {
  const { e, p } = start(source, "ndr", normalizedAt);
  if (!p) return e.done();
  e.emit("tracking_event", "ndr", { scope: "account", externalId: source.nativeId }, {
    financialBasis: "not_applicable",
    referencedKeys: [...ref("shipment", text(p, "shipment_id")), ...ref("awb", text(p, "awb"))],
    attributes: {
      stage: present("delivery_attempted"),
      attempt: e.text(field(p, "ndr_attempt")),
      reason_claim: e.text(field(p, "ndr_reason")),
      current_status: e.text(field(p, "status")),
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

const handlers: Record<string, (source: SourceEvidence, normalizedAt: string) => ReturnType<typeof order>> = {
  shipment, order, return_order: returnOrder, tracking_observation: tracking, ndr,
  channel: noKind("channel"), pickup_location: noKind("pickup_location"), wallet_balance: noKind("wallet_balance"),
  statement_balance: noKind("statement_balance"), weight_discrepancy: noKind("weight_discrepancy"),
};

export const shiprocketNormalizers: Normalizer[] = Object.entries(handlers).map(([objectType, run]) => ({
  id: `${ID}.${objectType}`, version: VERSION, provider: "shiprocket", objectTypes: [objectType], normalize: run,
}));
