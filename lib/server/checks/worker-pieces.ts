import { headers } from "next/headers";
import { mayReadWorkerHistory, workerPieces, workerWindowStart, type WorkerJobFacts } from "@/lib/app-checks/worker-pieces";
import { AuthError } from "@/lib/server/auth";
import { uuidPattern } from "@/lib/server/operational/branch-facts";
import { productionAccess, productionActor } from "@/lib/server/production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { CheckReader } from "./index";
import { everyRow, rowsForIds } from "./rows";

type Receipt = { job_id: string; received_date: string; created_at: string; workspace_lines: WorkerJobFacts["issues"][number]["lines"] | null };
type Issue = Omit<Receipt, "received_date">;
type Recent = { production_jobs: Pick<WorkerJobFacts, "id" | "reference" | "process" | "outputs"> };

export const workerPiecesCheck: CheckReader = async ({ entity, params }) => {
  const actor = await productionActor(new Request("http://localhost/api/checks/worker-pieces", { headers: await headers() }));
  const access = await productionAccess(actor, entity);
  if (!mayReadWorkerHistory(actor.role, entity, access.grants)) throw new AuthError("Worker history is not permitted.", 403);
  const worker = params.get("worker") || "";
  if (!uuidPattern.test(worker)) throw new AuthError("Choose the job worker.", 400);
  const db = createSupabaseAdminClient();
  const recent = await everyRow<Recent>((from, to) => db.from("job_receive_records")
    .select("id,production_jobs!inner(id,reference:workspace->>reference,process:workspace->>process,outputs:workspace->outputs)")
    .eq("production_jobs.business_group_id", actor.businessGroupId)
    .eq("production_jobs.company_entity_id", entity)
    .eq("production_jobs.assigned_party_id", worker)
    .in("production_jobs.status", ["active", "completed"])
    .gte("received_date", workerWindowStart())
    .order("id").range(from, to), 2000);
  if (!recent?.length) return null;
  const jobs = new Map(recent.map(({ production_jobs: job }) => [job.id, job]));
  const ids = [...jobs.keys()];
  const [receipts, issues] = await Promise.all([
    rowsForIds<Receipt>(ids, (part, from, to) => db.from("job_receive_records")
      .select("id,job_id,received_date,created_at,workspace_lines").in("job_id", part).order("id").range(from, to), 4000),
    rowsForIds<Issue>(ids, (part, from, to) => db.from("job_issue_slips")
      .select("id,job_id,created_at,workspace_lines").in("job_id", part).order("id").range(from, to), 4000),
  ]);
  if (!receipts || !issues) return null;
  const lines = (row: Issue) => (Array.isArray(row.workspace_lines) ? row.workspace_lines : []);
  return workerPieces({
    business: actor.businessId, worker,
    jobs: [...jobs.values()].map((job) => ({
      id: job.id, reference: job.reference, process: job.process, outputs: Array.isArray(job.outputs) ? job.outputs : [],
      receipts: receipts.filter((row) => row.job_id === job.id).map((row) => ({ date: row.received_date, at: row.created_at, lines: lines(row) })),
      issues: issues.filter((row) => row.job_id === job.id).map((row) => ({ at: row.created_at, lines: lines(row) })),
    })),
  });
};
