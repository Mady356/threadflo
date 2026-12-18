import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { passportAccess, passportProfile, sharedPassport } from "./shared-passport";
import { productEvidence, CUSTOMER_REPLY_TASK, prepareCustomerReply } from "@/lib/intelligence/product-evidence";
import { productFactsText, resolveProductKnowledge } from "@/lib/passport/resolved";

export async function assertProductContext(actor: OperationalActor, branch: string, id: string, profileId?: string) {
  const { product } = await passportAccess(actor, id);
  if (product.current_entity_id !== branch) throw new AuthError("Product belongs to another branch.", 403);
  if (profileId) await passportProfile(actor, id, profileId);
}

export async function readProductEvidence(actor: OperationalActor, branch: string, id: string, profileId?: string) {
  await assertProductContext(actor, branch, id);
  const capture: Pick<Parameters<typeof productEvidence>[0], "source"> = {};
  const passport = await sharedPassport(actor, id, profileId, false, (profile, rowId) => { capture.source = { id: rowId, profile }; });
  if (passport.product.entity !== branch) throw new AuthError("Product belongs to another branch.", 403);
  const { source } = capture;
  const bundle = productEvidence({ product: passport.product, knowledge: source ? resolveProductKnowledge(source.profile) : passport.knowledge,
    unavailable: Boolean(passport.profileError), source, retrievedAt: new Date().toISOString() });
  return { passport, bundle };
}

export async function answerProduct(actor: OperationalActor, branch: string, id: string, question: string, profileId?: string) {
  const { passport: product, bundle } = await readProductEvidence(actor, branch, id, profileId);
  return {
    text: product.profileError || !product.knowledge
      ? `${product.product.title}: reviewed product knowledge is unavailable. No material, technique or reason for sales performance was inferred.`
      : productFactsText(product.product.title, product.knowledge),
    productFacts: product.knowledge, productId: id, productEvidence: bundle,
    ...(question.trim().replace(/[.!?]$/, "").toLowerCase() === CUSTOMER_REPLY_TASK.toLowerCase()
      ? { customerReply: prepareCustomerReply(bundle) } : {}),
    records: [{ id, kind: "product", label: product.product.title, href: `/more/products/${id}`, detail: product.product.code || "Code pending" }],
  };
}
