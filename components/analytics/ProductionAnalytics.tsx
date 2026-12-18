"use client";

import { businessToday } from "@/lib/threadflo/business-calendar";
import { useMemo } from "react";
import { AnalyticsList, AnalyticsListItem, AnalyticsMetric } from "@/components/analytics/AnalyticsPanel";
import { useOSStore } from "@/lib/os-store";

const EXTERNAL_TYPES = new Set(["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"]);

/** Owner-facing production intelligence — WIP, workers, QC, and bottlenecks. */
export function ProductionAnalytics() {
  const store = useOSStore();
  const today = businessToday();

  const metrics = useMemo(() => {
    const activeJobs = store.jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
    const withWorkers = activeJobs.filter((job) => ["sent", "acknowledged", "in_progress"].includes(job.status));
    const overdueSlips = store.jobIssueSlips.filter((slip) => slip.expected_return_date && slip.expected_return_date < today);
    const openQc = store.qcRecords.filter((row) => row.resolution_status === "open");
    const corrections = store.qcRecords.filter((row) => ["sent_back", "resolved"].includes(row.resolution_status));
    return { wip: activeJobs.length, withWorkers: withWorkers.length, overdue: overdueSlips.length, openQc: openQc.length, corrections: corrections.length };
  }, [store.jobIssueSlips, store.jobs, store.qcRecords, today]);

  const overdueSlips = useMemo(() => store.jobIssueSlips
    .filter((slip) => slip.expected_return_date && slip.expected_return_date < today)
    .slice(0, 6), [store.jobIssueSlips, today]);

  const workerLoad = useMemo(() => {
    const loads = new Map<string, { name: string; type: string; count: number }>();
    store.jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).forEach((job) => {
      const party = store.parties.find((row) => row.id === job.assigned_party_id);
      if (!party || !EXTERNAL_TYPES.has(party.party_type)) return;
      const row = loads.get(party.id) || { name: party.name, type: party.party_type, count: 0 };
      row.count += 1;
      loads.set(party.id, row);
    });
    return Array.from(loads.values()).sort((a, b) => b.count - a.count).slice(0, 6);
  }, [store.jobs, store.parties]);

  const qcItems = useMemo(() => store.qcRecords
    .filter((row) => row.resolution_status === "open")
    .slice(0, 6), [store.qcRecords]);

  return (
    <main className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <AnalyticsMetric label="WIP jobs" value={metrics.wip} />
        <AnalyticsMetric label="With external workers" value={metrics.withWorkers} />
        <AnalyticsMetric label="Overdue" value={metrics.overdue} />
        <AnalyticsMetric label="Open QC" value={metrics.openQc} />
        <AnalyticsMetric label="Corrections" value={metrics.corrections} />
      </div>

      <AnalyticsList title="Overdue job work" href="/production" hrefLabel="Full WIP view" empty="No overdue issue slips.">
        {overdueSlips.map((slip) => {
          const product = store.products.find((row) => row.id === slip.product_id);
          const party = store.parties.find((row) => row.id === slip.issued_to_party_id);
          return (
            <AnalyticsListItem
              key={slip.id}
              href={`/products/${slip.product_id}?tab=production`}
              title={slip.slip_number}
              subtitle={[product?.title, party?.name, slip.expected_return_date ? `due ${slip.expected_return_date}` : null].filter(Boolean).join(" · ")}
            />
          );
        })}
      </AnalyticsList>

      <AnalyticsList title="External worker load" href="/profiles/karigars" hrefLabel="Worker profiles" empty="No active external worker assignments.">
        {workerLoad.map((row) => (
          <AnalyticsListItem key={row.name} href="/profiles/karigars" title={row.name} subtitle={row.type.replaceAll("_", " ")} trailing={`${row.count} active`} />
        ))}
      </AnalyticsList>

      <AnalyticsList title="QC pending" href="/production/qc-correction" hrefLabel="QC records" empty="No open QC issues.">
        {qcItems.map((row) => {
          const product = store.products.find((entry) => entry.id === row.product_id);
          return (
            <AnalyticsListItem key={row.id} href={`/products/${row.product_id}?tab=production`} title={product?.title || row.product_id} subtitle={[row.issue_type, row.severity].filter(Boolean).join(" · ")} />
          );
        })}
      </AnalyticsList>
    </main>
  );
}
