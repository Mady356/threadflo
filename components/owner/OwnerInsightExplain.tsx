"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  ActionList,
  OwnerFreshness,
  OwnerPage,
  OwnerSection,
  OwnerShareBars,
} from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics, useOwnerInsightExplanation } from "@/lib/owner/use-owner-analytics";
import { getInsightById } from "@/lib/owner/insights";

export function OwnerInsightExplainPage() {
  const params = useParams<{ id: string }>();
  const insightId = params.id || "insight-inventory-ageing-90";
  const { input, ageing, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  const explanation = useOwnerInsightExplanation(insightId);
  const insight = getInsightById(input, insightId);
  const [tab, setTab] = useState<"category" | "supplier" | "colour">("category");

  if (!insight || !explanation) {
    return (
      <OwnerPage title="Insight">
        <p className="text-sm text-muted">Insight not available.</p>
        <Link href="/owner" className="mt-4 inline-block text-sm font-semibold text-sageDark">← Overview</Link>
      </OwnerPage>
    );
  }

  const tabs = [
    explanation.supporting.byCategory.length ? ("category" as const) : null,
    explanation.supporting.bySupplier.length ? ("supplier" as const) : null,
    explanation.supporting.byColour.length ? ("colour" as const) : null,
  ].filter(Boolean) as Array<"category" | "supplier" | "colour">;

  return (
    <OwnerPage
      title={explanation.question}
      meta={`${insight.metric?.formatted || formatOwnerInr(ageing.totalValue)}${insight.type === "inventory_ageing" ? ` · ${ageing.productCount} products` : ""}`}
      actions={<Link href="/owner" className="text-sm font-semibold text-sageDark">← Overview</Link>}
    >
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <OwnerSection title="Analysis">
        <p className="max-w-3xl text-base leading-relaxed text-ink">{explanation.analysis}</p>
      </OwnerSection>

      {explanation.keyReasons.length ? (
        <OwnerSection title="Key reasons">
          <ol className="grid max-w-2xl gap-2">
            {explanation.keyReasons.map((reason, index) => (
              <li key={reason} className="flex gap-3 text-sm leading-relaxed text-ink">
                <span className="font-semibold text-sageDark">{index + 1}.</span>
                <span>{reason}</span>
              </li>
            ))}
          </ol>
        </OwnerSection>
      ) : null}

      {explanation.caveats.length ? (
        <div className="max-w-2xl border-y border-[#e8dfd0]/70 py-4 text-sm text-muted">
          {explanation.caveats.map((caveat) => (
            <p key={caveat} className="leading-relaxed">{caveat}</p>
          ))}
        </div>
      ) : null}

      {tabs.length ? (
        <OwnerSection title="Supporting data">
          <div className="flex flex-wrap gap-2">
            {tabs.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold capitalize ${
                  tab === key ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-[#e8dfd0]"
                }`}
              >
                {key}
              </button>
            ))}
          </div>
          <div className="max-w-lg pt-2">
            <OwnerShareBars
              rows={
                tab === "category"
                  ? explanation.supporting.byCategory
                  : tab === "supplier"
                    ? explanation.supporting.bySupplier
                    : explanation.supporting.byColour
              }
            />
          </div>
        </OwnerSection>
      ) : null}

      {insight.recommendedActions?.length ? (
        <OwnerSection title="Recommended actions">
          <ActionList actions={insight.recommendedActions} />
        </OwnerSection>
      ) : null}

      {insight.type === "inventory_ageing" ? (
        <Link href="/owner/inventory/items?days=90" className="text-sm font-semibold text-sageDark">
          View {ageing.productCount} items →
        </Link>
      ) : null}
    </OwnerPage>
  );
}
