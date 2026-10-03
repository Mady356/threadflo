import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { createDatabaseKnowledgeStore } from "@/lib/intelligence/knowledge-db";
import { createKnowledgeStore, type KnowledgeStore } from "@/lib/intelligence/knowledge-store";

export async function openKnowledgeStore(): Promise<KnowledgeStore> {
  if (process.env.THREADFLO_KNOWLEDGE_DIR && process.env.NODE_ENV !== 'production' && !process.env.VERCEL) return createKnowledgeStore();
  if (!hasSupabaseAdminClient()) throw new Error('Shared product knowledge is unavailable: database configuration required. No local fact was saved.');
  const db = createSupabaseAdminClient();
  const probe = await db.from("product_knowledge_claims").select("id").limit(1);
  if (probe.error) throw new Error('Shared product knowledge is unavailable. No local fact was saved.');
  return createDatabaseKnowledgeStore(db);
}
