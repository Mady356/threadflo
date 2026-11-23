import { AuthError } from "./auth";
import { captureDB, captureScope } from "./smart-capture";
import { intelligenceDB } from "./intelligence-database";
import { scope } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";
import { readMotifIdentities } from "./motif-identities";
import { identityView, motifIdentitiesEnabled } from "@/lib/vision/motif-identities";
import { COMMERCE_RULES, motifCommerceEnabled, productLinks, summarizeCommerce, type ProductLinks } from "@/lib/vision/motif-commerce";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATES = ["proposed", "approved", "rejected", "unknown", "withdrawn"];

function enabled() {
  // Links decide on Phase 4 associations, so they are available only with motif identities.
  if (!motifCommerceEnabled() || !motifIdentitiesEnabled()) throw new AuthError("Motif commercial links are not enabled.", 404);
}

function fail(error: { message?: string } | null) {
  if (!error) return;
  const message = error.message || "";
  if (/link_denied/.test(message)) throw new AuthError("Your role cannot make this product-level decision.", 403);
  if (/link_evidence/.test(message)) throw new AuthError("The cited crop is no longer an accepted, current piece of evidence for this identity.", 409);
  if (/link_unbound/.test(message)) throw new AuthError("This crop was not captured for that product, so it cannot link them.", 409);
  if (/link_identity/.test(message)) throw new AuthError("The crop does not belong to this confirmed identity.", 409);
  if (/link_conflict|duplicate key/.test(message)) throw new AuthError("Someone changed this product link after you opened it. Reload and review again.", 409);
  if (/idempotency_conflict/.test(message)) throw new AuthError("This request was already saved with different details.", 409);
  if (/rationale_required|link_input/.test(message)) throw new AuthError("Add the missing details and a reason for this decision.", 400);
  if (/report_scope_too_large/.test(message)) throw new AuthError("This period has more than 20,000 source records. Narrow it; no partial total was returned.", 422);
  throw new AuthError("Product links could not be read or saved.", 503);
}

function period(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!DATE.test(from) || !DATE.test(to) || !(start <= end) || end - start > 366 * 86400000) throw new AuthError("Choose a period of up to one year.", 400);
}

// A domain the actor may not read is reported as not permitted instead of failing the whole view, and returns no figures.
async function permitted(actor: OperationalActor, entityId: string, domain: "sales" | "inventory") {
  try {
    await scope(actor, entityId, domain);
    return true;
  } catch (error) {
    if (error instanceof AuthError && error.status === 403) return false;
    throw error;
  }
}

async function source(actor: OperationalActor, entityId: string, family: "sales" | "stock", from: string, to: string) {
  const { data, error } = await intelligenceDB().rpc("intelligence_report_source", { p_business: actor.businessId, p_group: actor.businessGroupId, p_entity: entityId, p_family: family, p_from: from, p_to: to });
  fail(error);
  return data;
}

export async function readMotifCommerce(actor: OperationalActor, query: { entityId: string; identityId: string; from: string; to: string }) {
  enabled();
  if (!UUID.test(query.entityId) || !UUID.test(query.identityId)) throw new AuthError("Open a branch and a motif identity first.", 400);
  period(query.from, query.to);
  const catalogue = await readMotifIdentities(actor, query.entityId);
  const { data, error } = await captureDB().rpc("read_product_motif_links", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_role: actor.role, p_entity: query.entityId });
  fail(error);
  const links = data as ProductLinks;
  const view = identityView(catalogue, query.identityId);
  if (!view) throw new AuthError("This motif identity is outside your branch.", 404);
  const joined = productLinks(catalogue, links, query.identityId, query.entityId);
  const effective = joined.rows.filter(row => row.status === "effective").map(row => row.productId);
  const [salesAllowed, stockAllowed] = await Promise.all([permitted(actor, query.entityId, "sales"), permitted(actor, query.entityId, "inventory")]);
  const sales = effective.length && salesAllowed ? await source(actor, query.entityId, "sales", query.from, query.to) : null;
  const stock = effective.length && stockAllowed ? await source(actor, query.entityId, "stock", query.from, query.to) : null;
  return {
    identity: { requested: view.requested, historical: view.historical, id: view.identity.id, workingName: view.identity.working_name, status: view.identity.status, representative: view.representative.slice(0, 1) },
    links: joined,
    commerce: summarizeCommerce(effective, sales, stock?.rows || null),
    access: { sales: salesAllowed ? "permitted" : "not_permitted", stock: stockAllowed ? "permitted" : "not_permitted" },
    period: { from: query.from, to: query.to },
    asOf: new Date().toISOString(),
    rules: COMMERCE_RULES,
    retrievalQuality: "NOT_EVALUATED — insufficient independently reviewed real-garment evidence",
  };
}

export async function decideProductMotifLink(actor: OperationalActor, body: Record<string, unknown>) {
  enabled();
  const entityId = String(body.entityId || "");
  const key = String(body.idempotencyKey || "");
  if (!UUID.test(entityId) || key.length < 8 || key.length > 160 || !STATES.includes(String(body.state))) throw new AuthError("Invalid product link request.", 400);
  const input: Record<string, unknown> = { state: body.state };
  for (const field of ["productId", "identityId", "associationId", "expectedDecisionId"]) {
    const value = body[field];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !UUID.test(value)) throw new AuthError("Invalid product link request.", 400);
    input[field] = value;
  }
  if (!input.productId || !input.identityId || !input.associationId) throw new AuthError("Invalid product link request.", 400);
  if (body.rationale !== undefined && body.rationale !== null) {
    if (typeof body.rationale !== "string" || body.rationale.length > 280) throw new AuthError("Invalid product link request.", 400);
    input.rationale = body.rationale;
  }
  await captureScope(actor, entityId, "product");
  const { data, error } = await captureDB().rpc("decide_product_motif_link", {
    p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId, p_key: key, p_input: input,
  });
  fail(error);
  return data;
}
