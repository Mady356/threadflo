"use client";

import Link from "next/link";
import {
  OwnerEntityButton,
  OwnerFreshness,
  OwnerInsightRow,
  OwnerMetricRow,
  OwnerPage,
  OwnerReportLink,
  OwnerSection,
  OwnerShareBars,
  OwnerTable,
  OwnerEmpty,
} from "@/components/owner/ui";
import { formatOwnerInr, formatOwnerPct, greetingForNow } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOSStore } from "@/lib/os-store";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { getOverdueJobs } from "@/lib/owner/analytics";

export function OwnerOverviewPage() {
  const { activeUser } = useOSStore();
  const { insights, businessToday, ageing, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openProduct, openJob } = useOwnerPanel();
  const name = activeUser.name?.split(" ")[0] || "there";
  const overdue = getOverdueJobs(input).slice(0, 5);
  const attention = insights.slice(0, 4);
  const attentionProducts = ageing.products.slice(0, 5);

  return (
    <div className="grid gap-12">
      <header>
        <h1 className="font-display text-3xl tracking-tight text-ink md:text-[2.35rem]">
          {greetingForNow()}, {name}
        </h1>
        <p className="mt-1.5">
          <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
        </p>
      </header>

      <OwnerSection title="Needs attention">
        {attention.length ? (
          <div>
            {attention.map((insight) => (
              <OwnerInsightRow
                key={insight.id}
                title={insight.title}
                summary={insight.summary}
                href={insight.href}
                cta={
                  insight.domain === "production"
                    ? "Review jobs →"
                    : insight.explanationAvailable
                      ? "Understand why →"
                      : "Explore →"
                }
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">Nothing urgent from current records.</p>
        )}
      </OwnerSection>

      <OwnerSection title="Today">
        <OwnerMetricRow
          items={[
            {
              label: "Sales",
              value: businessToday.salesTotal > 0 ? formatOwnerInr(businessToday.salesTotal) : "—",
              hint: businessToday.salesDeltaPct != null
                ? `${businessToday.salesDeltaPct > 0 ? "+" : ""}${businessToday.salesDeltaPct}% vs prior month`
                : undefined,
            },
            {
              label: "Inventory",
              value: formatOwnerInr(businessToday.inventoryValue),
              hint: `${formatOwnerPct(businessToday.ageingSharePct)} ageing`,
            },
            {
              label: "Open jobs",
              value: String(businessToday.openJobs),
              hint: `${businessToday.overdueJobs} overdue`,
            },
            {
              label: "Customers",
              value: String(
                input.customerPassports.length
                  || input.parties.filter((p) => p.party_type === "customer").length
                  || "—",
              ),
            },
          ]}
        />
      </OwnerSection>

      {(attentionProducts.length > 0 || overdue.length > 0) && (
        <div className="grid gap-10 lg:grid-cols-2">
          {attentionProducts.length ? (
            <OwnerSection
              title="Ageing stock"
              action={<Link href="/owner/inventory/items?days=90" className="text-sm font-semibold text-sageDark">View all →</Link>}
            >
              <OwnerTable headers={["Product", "Days", "Value"]}>
                {attentionProducts.map((row) => (
                  <tr key={row.productId} className="border-b border-[#e8dfd0]/60 last:border-0">
                    <td className="py-3 pr-4">
                      <OwnerEntityButton onClick={() => openProduct(row.productId)}>{row.title}</OwnerEntityButton>
                      <p className="text-xs text-muted">{row.category}</p>
                    </td>
                    <td className="py-3 pr-4 tabular-nums text-muted">{row.daysAged}</td>
                    <td className="py-3 tabular-nums">{formatOwnerInr(row.value)}</td>
                  </tr>
                ))}
              </OwnerTable>
            </OwnerSection>
          ) : null}

          {overdue.length ? (
            <OwnerSection
              title="Overdue jobs"
              action={<Link href="/owner/production" className="text-sm font-semibold text-sageDark">View all →</Link>}
            >
              <OwnerTable headers={["Job", "Worker", "Days"]}>
                {overdue.map((job) => (
                  <tr key={job.id} className="border-b border-[#e8dfd0]/60 last:border-0">
                    <td className="py-3 pr-4">
                      <OwnerEntityButton onClick={() => openJob(job.id)}>{job.productTitle}</OwnerEntityButton>
                    </td>
                    <td className="py-3 pr-4 text-muted">{job.partyName}</td>
                    <td className="py-3 tabular-nums text-muted">{job.daysOverdue}</td>
                  </tr>
                ))}
              </OwnerTable>
            </OwnerSection>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-sageDark">
        <Link href="/owner/inventory/ageing?days=90">View inventory ageing →</Link>
        <Link href="/owner/production">Open production jobs →</Link>
        <Link href="/owner/sales">See sales overview →</Link>
      </div>
    </div>
  );
}
