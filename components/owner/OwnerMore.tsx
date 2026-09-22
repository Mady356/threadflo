"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listOwnerDecisions, seedDemoOwnerDecision } from "@/lib/owner/decisions";
import { useOSStore } from "@/lib/os-store";
import type { OwnerDecision } from "@/lib/owner/types";
import { OWNER_REPORTS } from "@/lib/owner/reports";
import { OwnerPage, OwnerSection } from "@/components/owner/ui";

export function OwnerDecisionsPage() {
  const { businessGroup } = useOSStore();
  const [decisions, setDecisions] = useState<OwnerDecision[]>([]);

  useEffect(() => {
    seedDemoOwnerDecision(businessGroup.id);
    setDecisions(listOwnerDecisions(businessGroup.id));
  }, [businessGroup.id]);

  return (
    <OwnerPage title="Decisions">
      {!decisions.length ? (
        <p className="text-sm text-muted">No owner decisions recorded yet.</p>
      ) : (
        <div className="grid gap-4">
          {decisions.map((decision) => (
            <article key={decision.id} className="border-b border-[#e8dfd0]/70 py-4">
              <p className="font-semibold text-ink">
                {String(decision.recommendation_payload?.product || decision.recommendation_type)}
              </p>
              <p className="mt-2 text-sm text-muted">
                Suggested: {String(decision.recommendation_payload?.suggested_qty ?? decision.recommendation_type)}
              </p>
              <p className="text-sm text-muted">
                Response: {decision.owner_response}
                {decision.final_action ? ` · ${decision.final_action}` : ""}
              </p>
              <p className="mt-2 text-xs text-muted">Outcome: {decision.outcome_tracking_status}</p>
            </article>
          ))}
        </div>
      )}
    </OwnerPage>
  );
}

export function OwnerMorePage() {
  const links = [
    { href: "/owner/production", label: "Production" },
    { href: "/owner/customers", label: "Customers" },
    { href: "/owner/suppliers", label: "Suppliers" },
    { href: "/owner/ask", label: "Ask Satvaseekr" },
    { href: "/owner/decisions", label: "Decisions" },
    { href: "/settings", label: "Settings" },
  ];

  return (
    <OwnerPage title="More">
      <div className="grid gap-1">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="border-b border-[#e8dfd0]/70 py-4 text-sm font-semibold text-ink"
          >
            {link.label} →
          </Link>
        ))}
      </div>

      <OwnerSection title="Reports">
        <div className="grid gap-1">
          {OWNER_REPORTS.map((report) => (
            <Link
              key={report.key}
              href={report.href}
              className="border-b border-[#e8dfd0]/60 py-3 text-sm font-medium text-ink"
            >
              {report.title} →
            </Link>
          ))}
        </div>
      </OwnerSection>
    </OwnerPage>
  );
}
