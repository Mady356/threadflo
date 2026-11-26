export type PlanJobHistory = { id: string; reference: string; status: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A failed or malformed read cannot establish that a plan has no Job Issue. */
export function validPlanHistory(
  value: unknown,
  offset: number,
): value is { jobs: PlanJobHistory[]; next: number | null } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return (
    Array.isArray(body.jobs) &&
    body.jobs.length <= 25 &&
    (body.next === null ||
      (Number.isSafeInteger(body.next) && Number(body.next) === offset + 25)) &&
    new Set(body.jobs.map((row) => row?.id)).size === body.jobs.length &&
    body.jobs.every(
      (row) =>
        row &&
        typeof row === "object" &&
        typeof row.id === "string" &&
        uuid.test(row.id) &&
        typeof row.reference === "string" &&
        row.reference.trim().length > 0 &&
        [
          "active",
          "issued",
          "in_progress",
          "received",
          "completed",
          "cancelled",
          "discarded",
        ].includes(row.status),
    )
  );
}
