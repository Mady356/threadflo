import { supabase } from "@/lib/supabase";

const localId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function requireFields(input: Record<string, unknown>, fields: string[], label: string) {
  const missing = fields.filter((field) => input[field] === undefined || input[field] === null || input[field] === "");
  if (missing.length) throw new Error(`${label} missing required field(s): ${missing.join(", ")}`);
}

export async function insertRow<T extends Record<string, unknown>>(table: string, values: T, prefix = "row") {
  if (!supabase) return { id: localId(prefix), ...values };
  const { data, error } = await supabase.from(table).insert(values as never).select("*").single();
  if (error) throw error;
  return data;
}

export async function updateRows<T extends Record<string, unknown>>(table: string, match: Record<string, unknown>, patch: T) {
  if (!supabase) return { ...match, ...patch };
  let query = supabase.from(table).update(patch as never);
  Object.entries(match).forEach(([key, value]) => { query = query.eq(key, value as string); });
  const { data, error } = await query.select("*");
  if (error) throw error;
  return data;
}

export async function selectRows<T = unknown>(table: string, match?: Record<string, unknown>) {
  if (!supabase) return [] as T[];
  let query = supabase.from(table).select("*");
  Object.entries(match ?? {}).forEach(([key, value]) => { query = query.eq(key, value as string); });
  const { data, error } = await query;
  if (error) throw error;
  return data as T[];
}
