import {
  grouped,
  heldStock,
  materialRemaining,
  outstanding,
  type Job,
  type Stock,
} from "./workspace";

export function jobNextAction(job: Job, stocks: Stock[]) {
  if (job.status === "completed" && job.receiptMode === "single" && job.receiptId && !job.finalizedAt)
    return { label: "Finalize received costs", sheet: "finalize" } as const;
  if (job.status === "completed")
    return { label: "View job", sheet: null } as const;
  if (outstanding(job).some((line) => line.quantity > 0))
    return { label: "Receive items", sheet: "receive" } as const;
  if (
    stocks.some(
      (s) =>
        s.metadata.productionJob === job.id &&
        s.metadata.rework &&
        s.status === "in_production" &&
        s.quantity > 0,
    )
  )
    return { label: "Receive rework", sheet: "holds" } as const;
  if (heldStock(job, stocks).length)
    return { label: "Review held item", sheet: "holds" } as const;
  if (
    job.mode === "different" &&
    job.inputs.some((m) => materialRemaining(m) > 0)
  )
    return { label: "Reconcile materials", sheet: "reconcile" } as const;
  return { label: "View job", sheet: null } as const;
}

/** A slip contains a reference, not permission to read a job. */
export function jobScanQuery(raw: string): {
  id?: string;
  reference?: string;
  search?: string;
} {
  const value = raw.trim().slice(0, 300);
  const slip = value.match(/^THREADFLO JOB (.+)$/i);
  if (slip) return { reference: slip[1].trim() };
  try {
    const url = new URL(value, "https://threadflo.invalid");
    if (
      url.pathname === "/production" &&
      /^[0-9a-f-]{36}$/i.test(url.searchParams.get("job") || "")
    )
      return { id: url.searchParams.get("job")! };
  } catch {
    /* A barcode need not be a URL. */
  }
  return { search: value };
}

/** Whole days past the due date, counted on the business's own calendar day. */
export function jobDaysLate(job: Pick<Job, "status" | "due">, today: string) {
  if (job.status === "completed" || !/^\d{4}-\d{2}-\d{2}$/.test(job.due || "") || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return 0;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(job.due)) / 86_400_000));
}
/** Home order: the longest-late job first, then the rest as they came. */
export function jobHomeGroups(jobs: Job[], today: string) {
  const late = jobs.filter((job) => jobDaysLate(job, today) > 0)
    .sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  return { late, open: jobs.filter((job) => !late.includes(job)) };
}
/** Quantities as staff say them: "1 pc", "10 pcs + 2 m". */
export const countText = (rows: { quantity: number; unit: string }[]) => grouped(rows).replace(/\b1 pcs\b/g, "1 pc").replaceAll(" · ", " + ");
