import { hostedPhotoRun } from "./photo-reading";
import { garmentForCapture, type GarmentJob } from "./garment-queue";

type InvoiceRun = {
  id: string;
  mode: string;
  business_id: string;
  user_id: string;
  status: string;
  profile_shape?: { capQueryAssetId?: unknown; classificationLane?: unknown } | null;
};
/** Bills always run here. Product photos do when the hosted reader is on. */
const runsHere = (run: InvoiceRun) => run.mode === "invoice" || hostedPhotoRun(run);
type Dependencies = {
  find: (id: string) => Promise<GarmentJob | null>;
  work: (id: string, mode?: string) => Promise<boolean>;
};
const dependencies: Dependencies = {
  find: garmentForCapture,
  work: async (id, mode = "invoice") => {
    const { workOneGarment } = await import("./garment-worker");
    return workOneGarment(
      undefined,
      { deadlineMs: 180_000, leaseSeconds: 60, heartbeatMs: 10_000, hostedPhotos: mode === "product" },
      id,
      mode === "product" ? "garment" : "invoice",
    );
  },
};

/** Called only after an authenticated enqueue/resume POST, never a GET poll.
 * The same SQL lease fences external workers, duplicate POSTs and terminated functions.
 * This is bounded execution, not a durable scheduler: reopening can resume expired work.
 */
export async function dispatchInvoiceRun(run: InvoiceRun, deps = dependencies) {
  if (!runsHere(run) || !["queued", "processing"].includes(run.status))
    return false;
  const job = await deps.find(run.id);
  if (
    !job ||
    job.business_id !== run.business_id ||
    job.capture_run_id !== run.id ||
    job.job_input.kind !== (run.mode === "product" ? "capture" : "invoice") ||
    (run.mode === "product" && job.job_input.capQueryAssetId) ||
    job.job_input.userId !== run.user_id
  )
    return false;
  if (
    job.status !== "queued" &&
    !(job.status === "processing" && Date.parse(job.lease_until) <= Date.now())
  )
    return false;
  return run.mode === "product" ? deps.work(job.id, "product") : deps.work(job.id);
}

export function scheduleInvoiceRun(
  run: InvoiceRun,
  defer: (work: () => Promise<void>) => void,
) {
  if (!runsHere(run) || !["queued", "processing"].includes(run.status))
    return;
  defer(async () => {
    const started = Date.now();
    try {
      const claimed = await dispatchInvoiceRun(run);
      console.info("[invoice-dispatch]", {
        run: run.id,
        mode: run.mode,
        claimed,
        elapsedMs: Date.now() - started,
      });
    } catch {
      // No invoice text, credentials or provider payloads in runtime logs.
      console.error("[invoice-dispatch]", {
        run: run.id,
        error: "dispatch_failed",
        elapsedMs: Date.now() - started,
      });
    }
  });
}
