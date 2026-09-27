import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveKnowledge, type KnowledgeClaim, type KnowledgeScope, type VerificationStatus } from "@/lib/intelligence/knowledge";
import type { ConversationTurn, KnowledgeStore, NewClaim } from "@/lib/intelligence/knowledge-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function uuidOrNull(value: string | null | undefined) {
  return value && UUID.test(value) ? value : null;
}

function fromRow(row: Record<string, unknown>): KnowledgeClaim {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    productId: String(row.product_id),
    variantId: row.variant_id ? String(row.variant_id) : null,
    scope: row.scope as KnowledgeScope,
    scopeKey: row.scope_key ? String(row.scope_key) : null,
    attribute: String(row.attribute),
    value: row.value == null ? null : String(row.value),
    sourceKind: row.source_kind as KnowledgeClaim["sourceKind"],
    sourceRecordId: row.source_record_id ? String(row.source_record_id) : null,
    sourceImageId: row.source_image_id ? String(row.source_image_id) : null,
    modelId: row.model_id ? String(row.model_id) : null,
    modelVersion: row.model_version ? String(row.model_version) : null,
    preprocessingVersion: row.preprocessing_version ? String(row.preprocessing_version) : null,
    originalPrediction: row.original_prediction == null ? null : String(row.original_prediction),
    modelOutput: row.model_output == null ? null : String(row.model_output),
    rejectionReason: row.rejection_reason == null ? null : String(row.rejection_reason),
    verificationStatus: row.verification_status as VerificationStatus,
    createdAt: String(row.created_at),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
  };
}

export function createDatabaseKnowledgeStore(db: SupabaseClient): KnowledgeStore {
  return {
    file: "supabase:product_knowledge_claims",
    async add(input: NewClaim) {
      const now = input.createdAt || new Date().toISOString();
      const verificationStatus = input.verificationStatus || (input.sourceKind === "verified_fact" ? "human_verified" : "unreviewed");
      if (input.sourceKind === "verified_fact" && verificationStatus !== "human_verified") {
        throw new Error("A verified fact needs an explicit human verification.");
      }
      const row = {
        business_id: input.businessId,
        product_id: input.productId,
        variant_id: input.variantId || null,
        scope: input.scope || "product",
        scope_key: input.scopeKey || null,
        attribute: input.attribute,
        value: input.value,
        source_kind: input.sourceKind,
        source_record_id: input.sourceRecordId || null,
        source_image_id: input.sourceImageId || null,
        model_id: input.modelId || null,
        model_version: input.modelVersion || null,
        preprocessing_version: input.preprocessingVersion || null,
        original_prediction: input.originalPrediction ?? null,
        model_output: input.modelOutput ?? null,
        rejection_reason: input.rejectionReason ?? null,
        verification_status: verificationStatus,
        verified_by: uuidOrNull(input.verifiedBy),
        verified_at: verificationStatus === "human_verified" ? now : null,
        created_at: now,
      };
      const inserted = await db.from("product_knowledge_claims").insert(row).select("*").single();
      if (inserted.error || !inserted.data) throw new Error(inserted.error?.message || "The knowledge claim could not be saved.");
      return fromRow(inserted.data as Record<string, unknown>);
    },
    async correct(input) {
      return this.add({ ...input, sourceKind: "verified_fact", verificationStatus: "human_verified", originalPrediction: input.originalPrediction ?? null });
    },
    async claims(businessId: string) {
      const listed = await db.from("product_knowledge_claims").select("*").eq("business_id", businessId).order("created_at", { ascending: true });
      if (listed.error) throw new Error(listed.error.message);
      return (listed.data || []).map((row) => fromRow(row as Record<string, unknown>));
    },
    async resolve(businessId: string, productId: string, variantId: string | null = null) {
      return resolveKnowledge(await this.claims(businessId), businessId, productId, variantId);
    },
    async rebindProduct(businessId: string, fromProductId: string, toProductId: string) {
      if (fromProductId === toProductId) return 0;
      const updated = await db.from("product_knowledge_claims").update({ product_id: toProductId }).eq("business_id", businessId).eq("product_id", fromProductId).select("id");
      if (updated.error) throw new Error(updated.error.message);
      return updated.data?.length || 0;
    },
    async rememberTurn(turn) {
      const saved: ConversationTurn = { ...turn, id: randomUUID(), createdAt: turn.createdAt || new Date().toISOString() };
      const inserted = await db.from("intelligence_ask_turns").insert({
        id: saved.id,
        business_id: saved.businessId,
        user_id: uuidOrNull(saved.userId),
        conversation_id: saved.conversationId,
        question: saved.question,
        answer: saved.answer,
        product_id: saved.productId,
        created_at: saved.createdAt,
      }).select("id").single();
      if (inserted.error) throw new Error(inserted.error.message);
      return saved;
    },
    async conversation(businessId: string, conversationId: string) {
      const listed = await db.from("intelligence_ask_turns").select("*").eq("business_id", businessId).eq("conversation_id", conversationId).order("created_at", { ascending: true });
      if (listed.error) throw new Error(listed.error.message);
      return (listed.data || []).map((row) => ({
        id: String(row.id),
        businessId: String(row.business_id),
        userId: row.user_id ? String(row.user_id) : null,
        conversationId: String(row.conversation_id),
        question: String(row.question),
        answer: String(row.answer),
        productId: row.product_id ? String(row.product_id) : null,
        createdAt: String(row.created_at),
      }));
    },
  };
}
