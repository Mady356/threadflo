import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { EmployeeKey } from "./registry";

/** Hired now. Not knowing counts as no: an employee never works on a guess. */
export async function hired(business: string, key: EmployeeKey, db = createSupabaseAdminClient() as any): Promise<boolean> {
  const r = await db.from("business_employees").select("let_go_at").eq("business_id", business).eq("employee", key).maybeSingle(); return !r.error && Boolean(r.data) && !r.data.let_go_at;
}
