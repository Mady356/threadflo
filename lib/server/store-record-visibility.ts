import { AuthError } from "./auth";

export function visibleSalesVisit(user: string, visit: { status?: string; created_by?: string | null }) {
  return visit.status === "confirmed" || visit.created_by === user;
}

export function visibleProductionJob(user: string, job: { status?: string; created_by?: string | null }) {
  return job.status !== "draft" && job.status !== "discarded" || job.created_by === user;
}

export function assertDraftVisible(visible: boolean) {
  if (!visible) throw new AuthError("Record not found in this account.", 404);
}
