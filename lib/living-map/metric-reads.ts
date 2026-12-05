import { isUuid } from "@/lib/observability/model";
import type { SourceCoverage } from "@/lib/living-map/metrics";

export const ROW_LIMIT = 10_000;
const PAGE_SIZE = 500;
const READ_TIMEOUT_MS = 6_000;

type Page = { data: unknown; count: number | null; error: unknown };
type ReadPage = (options: {
  after: string | null; limit: number; count?: "exact"; head?: true; signal: AbortSignal;
}) => PromiseLike<Page>;

/** A stable unique-key traversal with exact cardinality checks. Each request has its own database snapshot. */
export async function readMetricRows<T>(
  table: string,
  run: ReadPage,
  { key = "id", rowLimit = ROW_LIMIT, signal = AbortSignal.timeout(READ_TIMEOUT_MS), singleStatement = false } = {},
): Promise<{ rows: T[]; coverage: SourceCoverage }> {
  const rows: T[] = [];
  const coverage: SourceCoverage = { table, rowsLoaded: 0, rowLimit, truncated: false, available: true, requests: 0 };
  const incomplete = (reason: NonNullable<SourceCoverage["reason"]>, available = true) => ({
    rows: [],
    coverage: { ...coverage, reason, available, truncated: available },
  });
  const pageSize = Math.min(rowLimit, PAGE_SIZE);
  const maxPages = singleStatement ? 1 : Math.max(2, Math.ceil(rowLimit / pageSize));
  let after: string | null = null;
  let expected = 0;
  try {
    for (let page = 0; page < maxPages; page++) {
      signal.throwIfAborted();
      coverage.requests!++;
      const first = page === 0;
      const limit = first ? pageSize : Math.min(expected - rows.length, pageSize);
      const response = await run({ after, limit, count: first ? "exact" : undefined, signal });
      if (response.error || !Array.isArray(response.data)) return incomplete("query_failed", false);
      if (first) {
        if (typeof response.count !== "number" || !Number.isSafeInteger(response.count) || response.count < 0) {
          return incomplete("count_unavailable", false);
        }
        expected = response.count;
        if (expected > rowLimit) {
          if (singleStatement) coverage.rowsLoaded = Math.min(response.data.length, limit);
          return incomplete("row_limit_reached");
        }
      }
      if (response.data.length > limit || rows.length + response.data.length > expected
        || (response.data.length === 0 && rows.length < expected)) return incomplete("incomplete_pages");
      for (const row of response.data) {
        const id: unknown = row?.[key];
        if (typeof id !== "string" || !isUuid(id) || (after !== null && id <= after)) {
          return incomplete("incomplete_pages");
        }
        after = id;
        rows.push(row as T);
      }
      coverage.rowsLoaded = rows.length;
      if (singleStatement && rows.length !== expected) return incomplete("incomplete_pages");
      if (rows.length !== expected) continue;
      if (first) return { rows, coverage: { ...coverage, consistency: "single_statement" } };

      signal.throwIfAborted();
      coverage.requests!++;
      const check = await run({ after: null, limit: 1, count: "exact", head: true, signal });
      if (check.error) return incomplete("query_failed", false);
      if (typeof check.count !== "number" || !Number.isSafeInteger(check.count) || check.count < 0) {
        return incomplete("count_unavailable", false);
      }
      if (check.count !== expected) return incomplete("source_changed");
      return { rows, coverage: { ...coverage, consistency: "read_committed_pages" } };
    }
    return incomplete("page_budget_reached");
  } catch {
    return incomplete("query_failed", false);
  }
}

export class InvalidMetricScope extends Error {
  constructor(message = "Provide a valid businessId or omit it for the global operator view.") {
    super(message);
  }
}

export function parseMetricBusinessId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !isUuid(value)) throw new InvalidMetricScope();
  return value;
}
