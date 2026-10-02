import { garmentForCapture, type GarmentJob } from "./garment-queue";

type InvoiceRun = {
  id: string;
  mode: string;
  business_id: string;
  user_id: string;
  status: string;
};
type Dependencies = {
  find: (id: string) => Promise<GarmentJob | null>;
  work: (id: string) => Promise<boolean>;
};
const dependencies: Dependencies = {
  find: garmentForCapture,
  work: async (id) => {
    const { workOneGarment } = await import("./garment-worker");
    return workOneGarment(
      undefined,
      { deadlineMs: 180_000, leaseSeconds: 60, heartbeatMs: 10_000 },
      id,
      "invoice",
    );
  },
};

/** Called only after an authenticated enqueue/resume POST, never a GET poll.
 * The same SQL lease fences external workers, duplicate POSTs and terminated functions.
 * This is bounded execution, not a durable scheduler: reopening can resume expired work.
 */
export async function dispatchInvoiceRun(run: InvoiceRun, deps = dependencies) {
  if (run.mode !== "invoice" || !["queued", "processing"].includes(run.status))
    return false;
  const job = await deps.find(run.id);
  if (
    !job ||
    job.business_id !== run.business_id ||
    job.capture_run_id !== run.id ||
    job.job_input.kind !== "invoice" ||
    job.job_input.userId !== run.user_id
  )
    return false;
  if (
    job.status !== "queued" &&
    !(job.status === "processing" && Date.parse(job.lease_until) <= Date.now())
  )
    return false;
  return deps.work(job.id);
}

export function scheduleInvoiceRun(
  run: InvoiceRun,
  defer: (work: () => Promise<void>) => void,
) {
  if (run.mode !== "invoice" || !["queued", "processing"].includes(run.status))
    return;
  defer(async () => {
    const started = Date.now();
    try {
      const claimed = await dispatchInvoiceRun(run);
      console.info("[invoice-dispatch]", {
        run: run.id,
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
