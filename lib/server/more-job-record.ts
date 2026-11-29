import { AuthError } from "./auth";
import {
  productionAccess,
  productionJobDetail,
  productionLimitedRows,
} from "./production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { OperationalActor } from "./operational/authz";
import {
  jobReceiptReference,
  type Job,
  type Material,
} from "@/lib/production/workspace";

export type HistoricalReceiptLine = {
  kind: string;
  name: string;
  unit: string;
  quantity: number;
  location?: string;
  inputId?: string;
  orderGroupId?: string;
  allocations?: { location: string; quantity: number }[];
};

export async function moreJobRecord(
  actor: OperationalActor,
  entity: string,
  kind: "issue" | "receipt",
  id: string,
  offset: number,
  access: Awaited<ReturnType<typeof productionAccess>>,
) {
  const table = kind === "issue" ? "job_issue_slips" : "job_receive_records";
  const client = createSupabaseAdminClient();
  const lookup = await client
    .from(table)
    .select(
      "id,job_id,production_jobs!inner(company_entity_id,business_group_id)",
    )
    .eq("id", id)
    .eq("production_jobs.company_entity_id", entity)
    .eq("production_jobs.business_group_id", actor.businessGroupId)
    .maybeSingle();
  if (lookup.error) throw new AuthError("Production record unavailable.", 503);
  if (!lookup.data) throw new AuthError("Production record unavailable.", 404);
  const jobId = lookup.data.job_id;
  const [original] = await productionLimitedRows(
    table,
    { id, job_id: jobId },
    { limit: 1 },
  );
  if (!original) throw new AuthError("Production record unavailable.", 404);
  // Pre-workspace slips remain available through their existing voucher renderer.
  if (
    !Array.isArray(original.workspace_lines) ||
    !original.workspace_lines.length ||
    original.workspace_lines.some(
      (line: Partial<HistoricalReceiptLine> | null) =>
        !line ||
        typeof line.name !== "string" ||
        typeof line.unit !== "string" ||
        !Number.isFinite(line.quantity) ||
        !line.name.trim() ||
        !line.unit.trim() ||
        (kind === "receipt" && typeof line.kind !== "string"),
    )
  )
    return { legacy: true as const };
  const detail = await productionJobDetail(actor, entity, jobId, access);
  const job = detail.job as Job;
  const slips = await productionLimitedRows(
    "job_issue_slips",
    { job_id: jobId },
    { columns: "id,slip_number", limit: 2 },
  );
  const sole = slips.length === 1 ? slips[0] : null;
  const explicit =
    kind === "receipt" && original.issue_slip_id
      ? (
          await productionLimitedRows(
            "job_issue_slips",
            { job_id: jobId, id: original.issue_slip_id },
            { columns: "id,slip_number", limit: 1 },
          )
        )[0]
      : null;
  const issue =
    kind === "issue"
      ? { id, slip_number: original.slip_number }
      : original.issue_slip_id
        ? explicit
        : sole;
  const receiptRows =
    kind === "issue"
      ? await productionLimitedRows(
          "job_receive_records",
          sole ? { job_id: jobId } : { job_id: jobId, issue_slip_id: id },
          {
            columns: "id,received_date",
            order: "created_at",
            ascending: false,
            offset,
            limit: 31,
          },
        )
      : [];
  const receiptLines: HistoricalReceiptLine[] =
    kind === "receipt" ? original.workspace_lines : [];
  const issueLines: Material[] =
    kind === "issue" ? original.workspace_lines : [];
  const groups = new Set(
    [
      ...issueLines.map((l) => l.orderGroupId),
      ...receiptLines.flatMap((l) => [
        l.orderGroupId,
        job.inputs.find((m) => m.id === l.inputId)?.orderGroupId,
      ]),
    ].filter(Boolean),
  );
  return {
    legacy: false as const,
    job,
    kind,
    id,
    reference:
      kind === "receipt"
        ? jobReceiptReference(id)
        : (original.slip_number as string),
    date: String(
      kind === "receipt" ? original.received_date : original.issue_date,
    ),
    issue: issue
      ? { id: String(issue.id), reference: String(issue.slip_number) }
      : null,
    originalSlipAvailable: Boolean(
      sole &&
      issue &&
      sole.id === issue.id &&
      sole.slip_number === job.reference &&
      job.orderGroups?.length,
    ),
    issueLines,
    receiptLines,
    groups: (job.orderGroups || []).filter((g) => groups.has(g.id)),
    receipts: receiptRows.slice(0, 30).map((r) => ({
      id: String(r.id),
      date: String(r.received_date),
      reference: jobReceiptReference(r.id),
    })),
    next: receiptRows.length > 30 ? offset + 30 : null,
    worker:
      detail.workers.find((w) => w.id === job.worker)?.name ||
      "Worker not recorded",
    store: detail.entities.find((e) => e.id === entity)?.name || "Business",
    locations: detail.locations.map((l) => ({ id: l.id, name: l.name })),
  };
}
export type MoreJobRecord = Exclude<
  Awaited<ReturnType<typeof moreJobRecord>>,
  { legacy: true }
>;
