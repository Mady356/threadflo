"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AskField,
  InsightCard,
  MetricTile,
  OwnerFreshness,
  OwnerSection,
  moneyOrDash,
} from "@/components/owner/ui";
import { listOwnerDecisions, seedDemoOwnerDecision } from "@/lib/owner/decisions";
import { formatOwnerInr, formatOwnerPct, greetingForNow } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOSStore } from "@/lib/os-store";
import { useWorkerFormMode } from "@/lib/worker-form-mode";
import type { OwnerDecision } from "@/lib/owner/types";

export function OwnerOverviewPage() {
  const { activeUser, businessGroup } = useOSStore();
  const { insights, businessToday, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  const { isPhoneMode, hydrated } = useWorkerFormMode();
  const phone = hydrated && isPhoneMode;
  const [decisions, setDecisions] = useState<OwnerDecision[]>([]);

  useEffect(() => {
    seedDemoOwnerDecision(businessGroup.id);
    setDecisions(listOwnerDecisions(businessGroup.id).slice(0, 3));
  }, [businessGroup.id]);

  const name = activeUser.name?.split(" ")[0] || "there";

  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        {!phone ? <p className="text-sm font-medium text-muted">{businessGroup.name}</p> : null}
        <h1 className="font-display text-3xl text-ink md:text-4xl">
          {greetingForNow()}, {name}
        </h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <OwnerSection title="Here's what needs attention">
        {insights.length ? (
          <div className={`grid gap-3 ${phone ? "" : "md:grid-cols-2 xl:grid-cols-3"}`}>
            {insights.slice(0, 3).map((insight) => (
              <InsightCard
                key={insight.id}
                insight={insight}
                cta={
                  insight.domain === "production"
                    ? "Review production →"
                    : insight.explanationAvailable
                      ? "Understand why →"
                      : "Explore →"
                }
                compact={phone}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">
            Not enough operational history yet for Owner insights. As purchases, transfers, sales, and jobs are recorded, Satvaseekr will surface what needs attention.
          </p>
        )}
      </OwnerSection>

      <OwnerSection title="Business today">
        <div className={`grid gap-3 ${phone ? "grid-cols-1" : "sm:grid-cols-3"}`}>
          <MetricTile
            label="Sales"
            value={moneyOrDash(businessToday.salesTotal)}
            hint={
              businessToday.salesDeltaPct != null
                ? `${businessToday.salesDeltaPct > 0 ? "+" : ""}${businessToday.salesDeltaPct}% vs prior month`
                : "This month"
            }
          />
          <MetricTile
            label="Inventory"
            value={formatOwnerInr(businessToday.inventoryValue)}
            hint={`${formatOwnerPct(businessToday.ageingSharePct)} ageing (90+ days)`}
          />
          <MetricTile
            label="Production"
            value={`${businessToday.openJobs} jobs`}
            hint={`${businessToday.overdueJobs} overdue`}
          />
        </div>
      </OwnerSection>

      {!phone ? (
        <OwnerSection title="What's changing">
          <div className="grid gap-3 md:grid-cols-3">
            <Link href="/owner/sales" className="rounded-2xl bg-white p-4 ring-1 ring-border/50 transition hover:bg-[#fbf8f1]">
              <p className="text-xs font-medium text-muted">Sales</p>
              <p className="mt-2 font-display text-xl text-ink">{moneyOrDash(businessToday.salesTotal)}</p>
              <p className="mt-1 text-sm text-muted">Open sales overview</p>
            </Link>
            <Link href="/owner/inventory/ageing?days=90" className="rounded-2xl bg-white p-4 ring-1 ring-border/50 transition hover:bg-[#fbf8f1]">
              <p className="text-xs font-medium text-muted">Inventory ageing</p>
              <p className="mt-2 font-display text-xl text-ink">{formatOwnerPct(businessToday.ageingSharePct)}</p>
              <p className="mt-1 text-sm text-muted">Explore 90+ day stock</p>
            </Link>
            <Link href="/owner/production" className="rounded-2xl bg-white p-4 ring-1 ring-border/50 transition hover:bg-[#fbf8f1]">
              <p className="text-xs font-medium text-muted">Production</p>
              <p className="mt-2 font-display text-xl text-ink">{businessToday.overdueJobs} overdue</p>
              <p className="mt-1 text-sm text-muted">Review open jobs</p>
            </Link>
          </div>
        </OwnerSection>
      ) : null}

      <OwnerSection title="Ask Satvaseekr">
        <AskField />
        <div className="flex flex-wrap gap-2">
          {[
            { q: "Why is inventory ageing?", href: "/owner/ask?q=Why%20is%20inventory%20ageing%3F" },
            { q: "What is selling fastest?", href: "/owner/ask?q=What%20is%20selling%20fastest%3F" },
            { q: "Which jobs are overdue?", href: "/owner/ask?q=Which%20jobs%20are%20overdue%3F" },
          ].map((item) => (
            <Link
              key={item.q}
              href={item.href}
              className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-border/60"
            >
              {item.q}
            </Link>
          ))}
        </div>
      </OwnerSection>

      {decisions.length ? (
        <OwnerSection
          title="Recent decisions"
          action={
            <Link href="/owner/decisions" className="text-sm font-semibold text-sageDark">
              View all
            </Link>
          }
        >
          <div className="grid gap-3">
            {decisions.map((decision) => {
              const suggested = decision.recommendation_payload?.suggested_qty;
              const product = decision.recommendation_payload?.product;
              return (
                <Link
                  key={decision.id}
                  href="/owner/decisions"
                  className="rounded-2xl bg-white p-4 ring-1 ring-border/50"
                >
                  <p className="font-semibold text-ink">{String(product || decision.recommendation_type)}</p>
                  <p className="mt-2 text-sm text-muted">
                    Satvaseekr suggested: {suggested != null ? `${suggested} pieces` : decision.recommendation_type}
                  </p>
                  <p className="text-sm text-muted">
                    You chose: {decision.final_action || decision.owner_response}
                  </p>
                  <p className="mt-2 text-xs font-medium text-muted">
                    Outcome tracking: {decision.outcome_tracking_status}
                  </p>
                </Link>
              );
            })}
          </div>
        </OwnerSection>
      ) : null}
    </div>
  );
}
