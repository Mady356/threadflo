export function sameLabel(left: unknown, right: string) {
  return (
    typeof left === "string" &&
    !!right &&
    left.toLowerCase() === right.toLowerCase()
  );
}
export type ScanWorkflow = "find" | "production" | "sales";
export type ScanRecord = {
  id: string;
  kind: "product" | "master" | "lot" | "piece" | "job";
  productId: string;
  code: string;
  itemCode: string;
  name: string;
  location?: string;
  status?: string;
  reason?: string;
};
export type RelatedJob = {
  id: string;
  reference: string;
  status: string;
  process?: string;
  worker?: string;
};
export type Resolution =
  | {
      kind: "match";
      record: ScanRecord;
      jobs?: RelatedJob[];
      jobsUnavailable?: boolean;
    }
  | { kind: "suggestion"; name: string; code: string }
  | { kind: "ambiguous" | "unknown" };
export type Candidate = ScanRecord & { exact: boolean };
export function resolveCandidates(rows: Candidate[]): Resolution {
  const exact = rows.filter((row) => row.exact);
  // Some historical labels repeat the parent SKU alongside a single stock barcode.
  // Keep the physical identity only when every parent match belongs to that same item.
  const stock = exact.filter(
    (row) => row.kind === "piece" || row.kind === "lot",
  );
  const matches =
    stock.length === 1 &&
    exact.every(
      (row) =>
        row === stock[0] ||
        (row.kind === "product" && row.id === stock[0].productId),
    )
      ? stock
      : exact;
  const distinct = new Map(
    matches.map((row) => [row.kind + "/" + row.id, row]),
  );
  if (distinct.size > 1) return { kind: "ambiguous" };
  if (distinct.size === 1) {
    const { exact: _exact, ...record } = [...distinct.values()][0];
    return { kind: "match", record };
  }
  const suggestions = new Map(
    rows
      .filter((r) => r.kind === "product" || r.kind === "master")
      .map((r) => [r.kind + "/" + r.id + "/" + r.code, r]),
  );
  if (suggestions.size === 1) {
    const { code, name } = [...suggestions.values()][0];
    return { kind: "suggestion", code, name };
  }
  return { kind: "unknown" };
}

/**
 * The scanner hands the match it has just resolved to the item screen it opens, so the
 * screen can show the scanned piece at once instead of asking the server the same
 * question again. Kept in this tab's memory only, for a few seconds, and only for the
 * same workflow, location, label and record. The item screen still checks the label
 * with the server straight after and replaces this with the fresh answer.
 */
const HANDOFF_MS = 5000;
const handoffs = new Map<string, { at: number; result: Extract<Resolution, { kind: "match" }> }>();
const handoffKey = (workflow: ScanWorkflow, entity: string, code: string) =>
  `${workflow}\u0000${entity}\u0000${code}`;
export function handOffResolution(workflow: ScanWorkflow, entity: string, code: string, result: Resolution) {
  for (const [key, value] of handoffs) if (Date.now() - value.at > HANDOFF_MS) handoffs.delete(key);
  if (result.kind === "match") handoffs.set(handoffKey(workflow, entity, code), { at: Date.now(), result });
}
export function handedOffResolution(workflow: ScanWorkflow, entity: string, code: string, id: string) {
  const key = handoffKey(workflow, entity, code), value = handoffs.get(key);
  if (!value) return null;
  if (Date.now() - value.at > HANDOFF_MS || value.result.record.id !== id) {
    handoffs.delete(key);
    return null;
  }
  return value.result;
}

export async function lookupLabel(
  workflow: ScanWorkflow,
  entity: string,
  code: string,
  signal: AbortSignal,
  location = "",
  includeRelated = false,
): Promise<Resolution> {
  const response = await fetch(
    "/api/scanner/resolve?" +
      new URLSearchParams({
        workflow,
        entity,
        location,
        code,
        ...(includeRelated ? { related: "1" } : {}),
      }),
    { signal, cache: "no-store" },
  );
  if (!response.ok)
    throw Error(
      response.status === 403
        ? "This location is unavailable for your account."
        : "Could not check the code. Check your connection and try again.",
    );
  return response.json();
}
