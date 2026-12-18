import { noteDatabaseQuery, perfSpan } from "@/lib/server/performance";
import { mapConcurrent } from "@/lib/async-work";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type QueryError = { message?: string; code?: string } | null;
export type PagedRow = Record<string, any>;
type PageResult = { data: PagedRow[] | null; error: QueryError; count?: number | null };
type Admin = ReturnType<typeof createSupabaseAdminClient>;

/**
 * Reads up to `limit` rows across pages. PostgREST caps every response at its
 * max_rows (1,000 locally and by default when hosted), so a single
 * `.limit(5000)` silently stops at 1,000 rows. The first page carries an exact
 * count; the rest are read concurrently, stepping by the page size the server
 * actually returned. Queries must have a stable order (id last) so pages
 * neither overlap nor skip. `truncated` is true only when rows were left out.
 */
export async function paged(
  label: string,
  page: (from: number, to: number, count: boolean) => PromiseLike<PageResult>,
  limit: number,
): Promise<{ data: PagedRow[]; error: QueryError; total: number; truncated: boolean }> {
  const first = await perfSpan(label, () => { noteDatabaseQuery(); return page(0, limit - 1, true); });
  if (first.error) return { data: [], error: first.error, total: 0, truncated: false };
  const rows = first.data || [];
  const available = first.count ?? rows.length;
  const total = Math.min(limit, available);
  if (!rows.length || rows.length >= total)
    return { data: rows.slice(0, limit), error: null, total: available, truncated: available > limit };
  const starts: number[] = [];
  for (let from = rows.length; from < total; from += rows.length) starts.push(from);
  const rest = await mapConcurrent(starts, 4, (from) =>
    perfSpan(label, () => { noteDatabaseQuery(); return page(from, Math.min(total, from + rows.length) - 1, false); }),
  );
  const failed = rest.find((r) => r.error);
  if (failed) return { data: [], error: failed.error, total: 0, truncated: false };
  return { data: [...rows, ...rest.flatMap((r) => r.data || [])].slice(0, limit), error: null, total: available, truncated: available > limit };
}

/**
 * Rows of `table` whose `column` is one of `ids`, read in index-sized chunks.
 * Each chunk pages too, because one chunk can exceed max_rows (many stock rows
 * per product). Stops at `limit` and says whether rows were left out.
 */
export async function rowsForParents(
  admin: Admin,
  table: string,
  column: string,
  ids: string[],
  limit: number,
  narrow?: (query: any) => any,
) {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return { data: [] as PagedRow[], truncated: false };
  const chunks = Array.from({ length: Math.ceil(unique.length / 80) }, (_, index) => unique.slice(index * 80, index * 80 + 80));
  const out: PagedRow[] = [];
  let truncated = false;
  let start = 0;
  for (; start < chunks.length && out.length < limit; start += 4) {
    const results = await mapConcurrent(chunks.slice(start, start + 4), 4, async (chunk) => {
      const res = await paged(
        `db_${table}`,
        (from, to, count) => {
          const query = admin.from(table).select("*", count ? { count: "exact" } : undefined).in(column, chunk);
          return (narrow ? narrow(query) : query).order("id").range(from, to);
        },
        limit - out.length,
      );
      if (res.error) throw new Error(res.error.message);
      if (res.truncated) truncated = true;
      return res.data;
    });
    out.push(...results.flat());
  }
  if (out.length > limit || start < chunks.length) truncated = true;
  return { data: out.slice(0, limit), truncated };
}
