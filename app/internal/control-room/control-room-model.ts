import type { loadControlRoom } from "@/lib/living-map/control-room";
import { releaseEvidenceState } from "./release-evidence-state";

export type Snapshot = Awaited<ReturnType<typeof loadControlRoom>>;
export type ObservationState = "available" | "insufficient" | "stale" | "unavailable";
export type EvidenceSelection =
  | { kind: "finding" | "capability" | "investigation" | "approval"; id: string }
  | { kind: "observation"; id: keyof ReturnType<typeof observations> }
  | { kind: "benchmarks" };

const reasonLabels: Record<string, string> = {
  count_unavailable: "The source did not return an exact count.",
  incomplete_pages: "The source returned fewer records than its count.",
  no_confirmed_heartbeat: "No confirmed product-capture heartbeat.",
  heartbeat_does_not_measure_queue_or_execution_health: "The heartbeat does not measure queue or execution health.",
  heartbeat_expired: "The latest heartbeat exceeded the freshness threshold.",
  no_provider_health_evidence: "Recorded failure events do not establish provider reachability.",
  no_outcome_instrumentation: "Outcome instrumentation is unavailable.",
  one_or_more_rates_withheld: "One or more rates lack complete coverage or a sufficient sample.",
  preview_or_missing_coverage: "Only the available signal preview is shown.",
  read_failed: "The source could not be read.",
  row_limit_reached: "The snapshot reached its row limit.",
  source_unavailable: "The source could not establish coverage.",
  source_unconfigured: "This environment has no configured source.",
};

export const stateLabels: Record<ObservationState, string> = {
  available: "Observed",
  insufficient: "Insufficient",
  stale: "Stale",
  unavailable: "Unavailable",
};

const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "UTC",
});
const percentage = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

export function formatTime(input: string) {
  const parts = /^(\d{4}|[+-]\d{6})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/i.exec(input);
  if (!parts) return "Time unavailable";

  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > (daysInMonth[month - 1] ?? 0)) return "Time unavailable";

  const value = new Date(input);
  return Number.isNaN(value.valueOf()) ? "Time unavailable" : `${timestamp.format(value)} UTC`;
}

export function formatRate(value: number) {
  if (!Number.isFinite(value) || value < 0 || value > 1) return "Rate unavailable";
  if (value > 0 && value < 0.001) return "<0.1%";
  return percentage.format(value);
}

export function label(value: string) {
  return value.replace(/^\w+:/, "").replace(/[._-]/g, " ");
}

export function describeReason(reason: string | null) {
  return reason ? reasonLabels[reason] ?? label(reason) : null;
}

const repo = "https://github.com/Mady356/threadflo";

export function evidenceHref(reference: string, revision: string | null) {
  if (/^[\w.@/[\]-]+(?:#[\w-]+)?$/.test(reference)) {
    const [path, anchor] = reference.split("#");
    if (!path.split("/").every(part => part && part !== "." && part !== ".." && part !== ".git")) return null;
    // An unknown source revision receives plain text in the inspector.
    return revision && /^[a-f0-9]{40}$/.test(revision)
      ? `${repo}/blob/${revision}/${path}${anchor ? `#${anchor}` : ""}`
      : null;
  }
  try {
    const url = new URL(reference);
    return url.protocol === "https:" && !url.username && !url.password
      && ["github.com", "docs.google.com", "drive.google.com", "vercel.com", "supabase.com", "developers.openai.com", "releases.electronjs.org"].includes(url.hostname)
      ? url.href : null;
  } catch {
    return null;
  }
}

export function observations(runtime: Snapshot["runtime"]) {
  return {
    incidents: { title: "Active reports", observation: runtime.activeIncidents },
    integration: { title: "Recorded integration failures", observation: runtime.integrations.failureObservations },
    heartbeat: { title: "Product-capture heartbeat", observation: runtime.workers.productCaptureHeartbeat },
    signals: { title: "Failure signals", observation: runtime.failureSignals },
    rates: { title: "Workflow failure rates", observation: runtime.metrics },
    queue: { title: "Worker queue and execution health", observation: runtime.workers.queueAndExecutionHealth },
    providers: { title: "Provider reachability", observation: runtime.integrations.providerHealth },
  };
}

export function releaseEvidenceLabel(repository: Snapshot["repository"]) {
  switch (releaseEvidenceState(repository)) {
    case "unavailable":
      return "Build revision unavailable";
    case "different_revision":
      return repository.release.result === "pass" ? "Passed on another revision" : "Failed on another revision";
    case "unverified":
      return "Revision alignment unverified";
    case "passed":
      return "Passed on this revision";
    case "failed":
      return "Failed on this revision";
  }
}
