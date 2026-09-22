"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import { ActionList, AskField, OwnerFreshness, OwnerSection, ShareBars } from "@/components/owner/ui";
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
      <div className="py-16 text-center">
        <p className="font-display text-2xl text-ink">Insight not available</p>
        <Link href="/owner" className="mt-4 inline-block text-sm font-semibold text-sageDark">← Overview</Link>
      </div>
    );
  }

  const tabs = [
    explanation.supporting.byCategory.length ? ("category" as const) : null,
    explanation.supporting.bySupplier.length ? ("supplier" as const) : null,
    explanation.supporting.byColour.length ? ("colour" as const) : null,
  ].filter(Boolean) as Array<"category" | "supplier" | "colour">;

  return (
    <div className="grid gap-8">
      <header className="grid gap-2">
        <Link href="/owner" className="text-sm font-semibold text-sageDark">← Overview</Link>
        <h1 className="font-display text-3xl text-ink md:text-4xl">{explanation.question}</h1>
        <p className="text-sm text-muted">
          {insight.metric?.formatted || formatOwnerInr(ageing.totalValue)}
          {insight.type === "inventory_ageing" ? ` · ${ageing.productCount} products` : ""}
        </p>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <OwnerSection title="Satvaseekr analysis">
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
        <div className="max-w-2xl rounded-2xl bg-white/70 px-4 py-3 text-sm text-muted ring-1 ring-border/50">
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
                  tab === key ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-border/60"
                }`}
              >
                {key}
              </button>
            ))}
          </div>
          <div className="max-w-lg rounded-2xl bg-white p-4 ring-1 ring-border/50">
            <ShareBars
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

      <OwnerSection title="Ask Satvaseekr">
        <AskField href={`/owner/ask?insight=${encodeURIComponent(insightId)}`} />
      </OwnerSection>

      {insight.recommendedActions?.length ? (
        <OwnerSection title="Recommended actions">
          <ActionList actions={insight.recommendedActions} />
        </OwnerSection>
      ) : null}

      {insight.type === "inventory_ageing" ? (
        <Link
          href="/owner/inventory/items?days=90"
          className="inline-flex min-h-11 w-fit items-center rounded-xl bg-sage px-5 text-sm font-semibold text-white"
        >
          View {ageing.productCount} items
        </Link>
      ) : null}
    </div>
  );
}
