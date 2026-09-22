"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listOwnerDecisions, seedDemoOwnerDecision } from "@/lib/owner/decisions";
import { useOSStore } from "@/lib/os-store";
import type { OwnerDecision } from "@/lib/owner/types";

export function OwnerDecisionsPage() {
  const { businessGroup } = useOSStore();
  const [decisions, setDecisions] = useState<OwnerDecision[]>([]);

  useEffect(() => {
    seedDemoOwnerDecision(businessGroup.id);
    setDecisions(listOwnerDecisions(businessGroup.id));
  }, [businessGroup.id]);

  return (
    <div className="grid gap-6">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl text-ink">Decisions</h1>
        <p className="text-sm text-muted">
          Satvaseekr recommended → you chose → outcome tracking.
        </p>
      </header>

      {!decisions.length ? (
        <p className="text-sm text-muted">No owner decisions recorded yet.</p>
      ) : (
        <div className="grid gap-3">
          {decisions.map((decision) => (
            <article key={decision.id} className="rounded-2xl bg-white p-4 ring-1 ring-border/50">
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
              {decision.owner_reason ? (
                <p className="mt-2 text-sm text-ink">Reason: {decision.owner_reason}</p>
              ) : null}
              <p className="mt-3 text-xs font-medium text-muted">
                Outcome: {decision.outcome_tracking_status}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function OwnerMorePage() {
  const links = [
    { href: "/owner/production", label: "Production" },
    { href: "/owner/customers", label: "Customers" },
    { href: "/owner/suppliers", label: "Suppliers" },
    { href: "/owner/decisions", label: "Decisions / Activity" },
    { href: "/owner/ask", label: "Ask Satvaseekr" },
    { href: "/settings", label: "Settings" },
  ];

  return (
    <div className="grid gap-6">
      <header>
        <h1 className="font-display text-3xl text-ink">More</h1>
      </header>
      <div className="grid gap-2">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="rounded-2xl bg-white px-4 py-4 text-sm font-semibold text-ink ring-1 ring-border/50"
          >
            {link.label} →
          </Link>
        ))}
      </div>
    </div>
  );
}
