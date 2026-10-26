/** Capabilities live on the existing contact; no parallel worker master. */
export const workerPartyTypes = ["karigar", "jobber", "tailor", "dyer", "finisher", "embroiderer", "external_workshop"];
export type ProductionWorker = { id: string; name: string; phone?: string | null; updated_at?: string; party_type: string; metadata?: Record<string, any>; activeCount?: number; overdueCount?: number };
export function workerWorkTypes(worker: ProductionWorker): string[] {
  const m = worker.metadata || {};
  const values = Array.isArray(m.workTypes) ? m.workTypes : [];
  const fallback: Record<string, string> = { tailor: "Stitching", dyer: "Dyeing", finisher: "Finishing", embroiderer: "Embroidery" };
  return [...new Set([...values, m.defaultWorkType || (!values.length ? fallback[worker.party_type] : "")].filter((v): v is string => typeof v === "string" && Boolean(v.trim())).map(v => v.trim()))];
}
export function workerUnavailable(worker: ProductionWorker) {
  return worker.metadata?.archived === true || worker.metadata?.status === "archived";
}
export function workerProcess(worker: ProductionWorker, selected: string) {
  const types = workerWorkTypes(worker);
  return types.includes(selected) ? selected : String(worker.metadata?.defaultWorkType || types[0] || "");
}
