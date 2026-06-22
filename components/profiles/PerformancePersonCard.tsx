"use client";

import Link from "next/link";
import { formatHumanLabel } from "@/lib/os-format";
import type * as T from "@/lib/os-types";

function metricLines(category: T.PersonRoleCategory, metrics: Record<string, unknown>): Array<[string, string | number]> {
  const m = metrics;
  const num = (key: string, fallback = 0) => {
    const value = m[key];
    return typeof value === "number" ? value : fallback;
  };
  if (category === "production_partner") {
    return [
      ["Current jobs", num("current_jobs")],
      ["Overdue", num("overdue_jobs") || "—"],
      ["Completed", num("completed_jobs")],
      ["Turnaround", num("average_turnaround_days") ? `${num("average_turnaround_days")}d` : "—"],
      ["Outstanding", num("outstanding_payment") ? `Rs ${num("outstanding_payment").toLocaleString("en-IN")}` : "Clear"],
    ];
  }
  if (category === "salesperson") {
    return [
      ["Sales", num("sales_value") ? `Rs ${num("sales_value").toLocaleString("en-IN")}` : "—"],
      ["Shown", num("products_shown")],
      ["Sold", num("products_sold")],
      ["Conversion", num("conversion_rate") ? `${num("conversion_rate")}%` : "—"],
      ["Discounts", num("discount_requests")],
    ];
  }
  if (category === "warehouse") {
    return [
      ["Inward", num("inward_entries_processed")],
      ["Issues", num("job_issues_created")],
      ["Receipts", num("job_receipts_handled")],
      ["Transfers", num("transfers_completed")],
      ["Mismatches", num("pending_mismatches")],
    ];
  }
  if (category === "supplier_manufacturer") {
    return [
      ["Purchase value", num("invoice_value") ? `Rs ${num("invoice_value").toLocaleString("en-IN")}` : "—"],
      ["Outstanding", num("outstanding_amount") ? `Rs ${num("outstanding_amount").toLocaleString("en-IN")}` : "—"],
      ["Lead time", num("average_lead_time_days") ? `${num("average_lead_time_days")}d` : "—"],
      ["Returns", num("returns")],
      ["Products", num("supplied_products")],
    ];
  }
  if (category === "accounts") {
    return [
      ["Reviewed", num("transactions_reviewed")],
      ["Exports", num("exports_generated")],
      ["GST fixed", num("gst_warnings_resolved")],
      ["Pending", num("pending_accounting_issues")],
    ];
  }
  return [];
}

export function PerformancePersonCard({
  person,
  snapshot,
  href,
}: {
  person: T.PersonProfile;
  snapshot?: T.PersonPerformanceSnapshot;
  href: string;
}) {
  const metrics = snapshot?.metrics || {};
  const lines = metricLines(person.role_category, metrics);
  const theme = person.photo_url;

  return (
    <Link
      href={href}
      className="block overflow-hidden rounded-2xl bg-card shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/15"
    >
      <div className="flex items-start gap-3 p-4">
        {theme ? (
          <img src={theme} alt="" className="h-12 w-12 rounded-2xl object-cover ring-1 ring-border" />
        ) : (
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-sageSoft text-sm font-semibold text-ink">
            {person.name.slice(0, 1)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink">{person.name}</p>
          <p className="text-xs font-semibold text-ink/45">{formatHumanLabel(person.role_label)}</p>
        </div>
      </div>
      {lines.length > 0 ? (
        <div className="grid grid-cols-2 gap-px border-t border-border/70 bg-border/70 sm:grid-cols-3">
          {lines.map(([label, value]) => (
            <div key={label} className="bg-white px-3 py-2.5">
              <p className="text-sm font-semibold text-ink">{String(value ?? "—")}</p>
              <p className="text-[10px] font-medium uppercase tracking-wide text-ink/40">{label}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="border-t border-border/70 px-4 py-3 text-xs font-medium text-ink/45">{person.phone || "Open passport"}</p>
      )}
    </Link>
  );
}
