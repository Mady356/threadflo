import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { createDatabaseKnowledgeStore } from "@/lib/intelligence/knowledge-db";
import { createKnowledgeStore, type KnowledgeStore } from "@/lib/intelligence/knowledge-store";

export async function openKnowledgeStore(): Promise<KnowledgeStore> {
  if (process.env.THREADFLO_KNOWLEDGE_DIR) return createKnowledgeStore();
  if (!hasSupabaseAdminClient()) return createKnowledgeStore();
  const db = createSupabaseAdminClient();
  const probe = await db.from("product_knowledge_claims").select("id").limit(1);
  if (probe.error) return createKnowledgeStore();
  return createDatabaseKnowledgeStore(db);
}
