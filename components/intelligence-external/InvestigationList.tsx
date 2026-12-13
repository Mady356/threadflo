"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Screen } from "@/components/threadflo/ui";
import type { Investigation } from "@/lib/intelligence/external-research/contracts";
import "./external-intelligence.css";

const DEFAULT_DECISION = "Which buyer question, if any, should this merchant answer better on a cap product page?";

export function InvestigationList({ investigations, merchants }: { investigations: Investigation[]; merchants: { id: string; name: string }[] }) {
  const router = useRouter();
  const [merchant, setMerchant] = useState(merchants[0]?.id || "");
  const [decision, setDecision] = useState(DEFAULT_DECISION);
  const [products, setProducts] = useState("");
  const [evidenceClass, setEvidenceClass] = useState("observed");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function open() {
    setSaving(true);
    setMessage("");
    const product_scope = products.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
      const [label, url] = line.split(/\s+(?=https?:\/\/)/);
      return url ? { label: label.trim(), url } : { label };
    });
    const response = await fetch("/api/internal/intelligence/external", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ business_id: merchant, decision, product_scope, evidence_class: evidenceClass }),
    });
    const result = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) return setMessage(result.error || "The investigation was not opened.");
    router.push(`/internal/intelligence/external/${result.id}`);
  }

  return (
    <Screen title="External Intelligence">
      <p className="tf-meta">Founder review of external research for one merchant decision. Operator only. No provider calls are made from here.</p>
      <Link href="/internal/intelligence/external/decisions" className="tf-card ei-card" style={{ display: "block", color: "inherit" }} data-testid="decision-investigations-link">
        <p className="tf-eyebrow">Combined intelligence · read only</p>
        <strong>Decision investigations</strong>
        <p>Eight merchant questions answered from internal records and external evidence together, with sources, calculations and uncertainty.</p>
      </Link>
      <div className="tf-stack" data-testid="investigations">
        {investigations.length ? investigations.map((inv) => (
          <Link key={inv.id} href={`/internal/intelligence/external/${inv.id}`} className="tf-card ei-card" style={{ display: "block", color: "inherit" }}>
            <div className="tf-horizontal tf-wrap">
              <strong className="tf-grow">{inv.merchant_label}</strong>
              <Badge tone={inv.evidence_class === "synthetic_demo" ? "watch" : "neutral"}>{inv.evidence_class === "synthetic_demo" ? "Synthetic demo" : "Observed"}</Badge>
            </div>
            <p>{inv.decision}</p>
            <p className="tf-meta">{inv.product_scope.map((p) => p.label).join(", ") || "No product scope"} · opened {inv.created_at.slice(0, 10)}</p>
          </Link>
        )) : <p>No investigations yet.</p>}
      </div>
      <article className="tf-card ei-card" data-testid="open-investigation">
        <p className="tf-eyebrow">Open an investigation</p>
        <div className="ei-form">
          <label>Merchant
            <select aria-label="Merchant" value={merchant} onChange={(e) => setMerchant(e.target.value)}>
              {merchants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label>Decision question
            <textarea aria-label="Decision question" value={decision} maxLength={500} onChange={(e) => setDecision(e.target.value)} />
          </label>
          <label>Products in scope (one per line, optional link)
            <textarea aria-label="Products in scope" value={products} onChange={(e) => setProducts(e.target.value)} placeholder="Classic cotton cap https://example.com/products/classic-cap" />
          </label>
          <label>Evidence
            <select aria-label="Evidence" value={evidenceClass} onChange={(e) => setEvidenceClass(e.target.value)}>
              <option value="observed">Observed (real public evidence)</option>
              <option value="synthetic_demo">Synthetic demo</option>
            </select>
          </label>
          <Button variant="primary" loading={saving} disabled={!merchant || decision.trim().length < 3} onClick={() => void open()}>Open investigation</Button>
          {message ? <p role="status">{message}</p> : null}
        </div>
      </article>
    </Screen>
  );
}
