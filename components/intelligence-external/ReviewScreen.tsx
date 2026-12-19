"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Screen } from "@/components/threadflo/ui";
import type { InvestigationView } from "@/lib/server/external-intelligence/store";
import type { ItemRef, ThemeAnalysis, ThemeOutcome, Voice } from "@/lib/intelligence/external-research/rules";
import type { Verdict } from "@/lib/intelligence/external-research/contracts";
import { ImportRun } from "./ImportRun";
import "./external-intelligence.css";

const OUTCOME: Record<ThemeOutcome, { label: string; tone: "healthy" | "watch" | "neutral" | "urgent" }> = {
  supports_test: { label: "Supports proposing a test", tone: "healthy" },
  competitor_gap_experiment: { label: "Competitive gap: low-risk experiment", tone: "watch" },
  already_answered: { label: "Page already answers", tone: "neutral" },
  lead: { label: "Lead: needs more evidence", tone: "watch" },
  insufficient: { label: "Too little evidence", tone: "neutral" },
};
const VERDICT: Record<Verdict, string> = { investigate: "Investigate further", propose_test: "Propose a test", dismiss: "Dismiss" };
const TYPE: Record<string, string> = {
  buyer_question: "Buyer question",
  buyer_observation: "Buyer observation",
  creator_claim: "Creator claim",
  seller_promotion: "Seller promotion",
  other: "Other",
};
const PAGE: Record<string, string> = { answered: "Answered", partial: "Partly answered", not_stated: "Not stated", unknown: "Not checked" };
const human = (s: string | null) => (s ? s.replaceAll("_", " ") : "Whole investigation");
const day = (s: string | null) => (s ? s.slice(0, 10) : "undated");

function Original({ r }: { r: ItemRef }) {
  return (
    <a className="ei-a" href={r.item.url} target="_blank" rel="noopener noreferrer nofollow">
      Open original ({r.item.source}
      {r.item.rank != null ? ` #${r.item.rank}` : ""})
    </a>
  );
}

function Item({ r, copies }: { r: ItemRef; copies?: ItemRef[] }) {
  const i = r.item;
  return (
    <div className="ei-quote">
      <p>{i.paraphrase}</p>
      {i.excerpt ? <p><q>{i.excerpt}</q></p> : null}
      <div className="ei-chips">
        <span className="ei-chip" data-tone={i.evidence_type.startsWith("buyer") ? "buyer" : undefined}>{TYPE[i.evidence_type]}</span>
        {i.stance === "contradicts" ? <span className="ei-chip" data-tone="bad">Contrary</span> : null}
        <span className="ei-chip">{i.author ? `@${i.author.replace(/^@/, "")}` : "author unknown"}</span>
        <span className="ei-chip" data-tone={i.published_at ? undefined : "warn"}>published {day(i.published_at)}</span>
        <span className="ei-chip">collected {day(i.collected_at)}</span>
        {i.query ? <span className="ei-chip">“{i.query}”</span> : null}
        {i.geography ? <span className="ei-chip">{i.geography}</span> : null}
      </div>
      <Original r={r} />
      {copies && copies.length ? (
        <p className="tf-meta">
          Counted once. Also seen as {copies.length} cop{copies.length === 1 ? "y" : "ies"}:{" "}
          {copies.map((c, n) => (
            <span key={c.run + c.item.id}>
              {n ? ", " : ""}
              <a className="ei-a" href={c.item.url} target="_blank" rel="noopener noreferrer nofollow">{c.item.source}{c.item.author ? ` @${c.item.author.replace(/^@/, "")}` : ""}</a>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

function VoiceItem({ v }: { v: Voice }) {
  const lead = v.clusters[0].representative;
  return <Item r={lead} copies={v.clusters.flatMap((c) => c.items).filter((x) => x !== lead)} />;
}

function Theme({ t }: { t: ThemeAnalysis }) {
  return (
    <li data-theme={t.theme}>
      <div className="tf-horizontal tf-wrap">
        <strong className="tf-grow">{human(t.theme)}</strong>
        <Badge tone={OUTCOME[t.outcome].tone}>{OUTCOME[t.outcome].label}</Badge>
      </div>
      <p className="tf-meta">
        {t.rawBuyerMentions} buyer mention{t.rawBuyerMentions === 1 ? "" : "s"} → {t.buyerVoices.length} dated independent voice{t.buyerVoices.length === 1 ? "" : "s"}
        {t.undatedVoices.length ? ` · ${t.undatedVoices.length} undated (not counted)` : ""}
        {t.historicalVoices.length ? ` · ${t.historicalVoices.length} older than 24 months (history, not counted)` : ""}
        {t.competitorGap.sellers.length ? ` · ${t.competitorGap.sellers.length} competitor page${t.competitorGap.sellers.length === 1 ? "" : "s"} answer it (competitive observation)` : ""}
        {t.creatorClaims.length ? ` · ${t.creatorClaims.length} creator claim${t.creatorClaims.length === 1 ? "" : "s"} (not counted)` : ""}
      </p>
      <ul className="ei-list" style={{ marginTop: 8 }}>
        {t.buyerVoices.map((v) => <li key={v.key}><VoiceItem v={v} /></li>)}
        {t.undatedVoices.map((v) => <li key={v.key} data-undated="true"><span className="ei-chip" data-tone="warn">Undated: not counted</span><VoiceItem v={v} /></li>)}
        {t.historicalVoices.map((v) => <li key={v.key} data-historical="true"><span className="ei-chip" data-tone="warn">Older than 24 months: history</span><VoiceItem v={v} /></li>)}
        {t.creatorClaims.map((r) => <li key={r.run + r.item.id}><Item r={r} /></li>)}
        {t.sellerPromotions.map((r) => <li key={r.run + r.item.id}><Item r={r} /></li>)}
      </ul>
    </li>
  );
}

export function ReviewScreen({ view }: { view: InvestigationView }) {
  const { investigation: inv, analysis: a, sources } = view;
  const router = useRouter();
  const themes = a.themes;
  const [theme, setTheme] = useState<string>(a.overall.theme || "");
  const [verdict, setVerdict] = useState<Verdict>(a.overall.outcome === "supports_test" || a.overall.outcome === "competitor_gap_experiment" ? "propose_test" : a.overall.outcome === "insufficient" ? "dismiss" : "investigate");
  const [reason, setReason] = useState("");
  const [measure, setMeasure] = useState("");
  const [comparison, setComparison] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const contrary = useMemo(() => themes.flatMap((t) => t.contraryVoices.map((v) => ({ t, v }))), [themes]);
  const synthetic = inv.evidence_class === "synthetic_demo";

  async function save() {
    setSaving(true);
    setStatus("");
    const response = await fetch(`/api/internal/intelligence/external/${inv.id}/reviews`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: theme || null, verdict, reason, proposed_measure: measure, comparison }),
    });
    const result = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) return setStatus(result.error || "That review did not save.");
    setStatus("Review saved.");
    setReason("");
    router.refresh();
  }

  return (
    <Screen title="External Intelligence" back="/internal/intelligence/external" className="ei-screen">
      {synthetic ? <div className="ei-synthetic" role="note" data-testid="synthetic-banner">Synthetic demo evidence. These records show how the rules behave. They are not observations of real buyers.</div> : null}

      <article className="tf-card ei-card" data-testid="scope">
        <p className="tf-eyebrow">Decision</p>
        <h2>{inv.decision}</h2>
        <p className="tf-meta">
          Merchant: <strong>{inv.merchant_label}</strong> · {synthetic ? "Synthetic demo" : "Observed evidence"} · opened {day(inv.created_at)}
        </p>
        {inv.product_scope.length ? (
          <div className="ei-chips">{inv.product_scope.map((p) => <span className="ei-chip" key={p.label}>{p.url ? <a href={p.url} target="_blank" rel="noopener noreferrer">{p.label}</a> : p.label}{p.sku ? ` · ${p.sku}` : ""}</span>)}</div>
        ) : <p className="tf-meta">No product scope recorded.</p>}
        <p className="tf-meta">
          {view.runs.length} run{view.runs.length === 1 ? "" : "s"} imported{view.runs.length ? `: ${view.runs.map((r) => `${r.run_key} (${day(r.collected_at)}, ${r.method}, ${r.evidence} items)`).join("; ")}` : ""}. Works without Shopify, Meta or chat connections.
        </p>
      </article>

      <article className="tf-card ei-card" data-testid="evidence-kinds">
        <p className="tf-eyebrow">What kind of evidence is this?</p>
        <div className="ei-numbers">
          <div><b data-testid="kind-demand">{a.totals.buyerVoices}</b><span>customer demand: dated buyer voices within 24 months</span></div>
          <div><b data-testid="kind-competitive">{themes.reduce((n, t) => n + t.competitorGap.sellers.length, 0)}</b><span>competitive observations: competitor pages answering a gap</span></div>
          <div><b data-testid="kind-hypotheses">{themes.filter((t) => t.outcome === "supports_test" || t.outcome === "competitor_gap_experiment").length}</b><span>hypotheses worth a test</span></div>
          <div><b data-testid="kind-measured">0</b><span>measured outcomes: none until a merchant test runs</span></div>
        </div>
      </article>

      <article className="tf-card ei-card" data-testid="decision-support">
        <p className="tf-eyebrow">What decision does this support?</p>
        <p className="ei-outcome" data-outcome={a.overall.outcome}>{a.overall.headline}</p>
        {view.current.length ? (
          <ul className="ei-list" style={{ marginTop: 8 }} data-testid="current-verdicts">
            {view.current.map((r) => (
              <li key={r.id}>
                <strong>{VERDICT[r.verdict]}</strong> · {human(r.theme)} · {new Date(r.created_at).toLocaleString()}
                <p>{r.reason}</p>
                {r.proposed_measure ? <p className="tf-meta">Measure: {r.proposed_measure}{r.comparison ? ` · Compare: ${r.comparison}` : ""} · Commercial impact: unmeasured</p> : null}
              </li>
            ))}
          </ul>
        ) : <p className="tf-meta">No verdict recorded yet.</p>}
      </article>

      <div className="ei-grid ei-two">
        <article className="tf-card ei-card" data-testid="people-said">
          <p className="tf-eyebrow">What did people actually say?</p>
          {themes.some((t) => t.rawBuyerMentions || t.creatorClaims.length || t.sellerPromotions.length) ? (
            <ul className="ei-list">{themes.filter((t) => t.rawBuyerMentions || t.creatorClaims.length || t.sellerPromotions.length).map((t) => <Theme key={t.theme} t={t} />)}</ul>
          ) : <p>No relevant buyer or creator content was imported.</p>}
        </article>

        <article className="tf-card ei-card" data-testid="independence">
          <p className="tf-eyebrow">How independent is the evidence?</p>
          <div className="ei-numbers">
            <div><b>{a.totals.items}</b><span>items reviewed</span></div>
            <div><b>{a.totals.relevant}</b><span>relevant</span></div>
            <div><b>{a.totals.duplicateCopies}</b><span>duplicate copies collapsed</span></div>
            <div><b data-testid="buyer-voices">{a.totals.buyerVoices}</b><span>dated independent buyer voices</span></div>
          </div>
          <h3>Coverage</h3>
          <p data-testid="coverage" data-status={a.coverage.status}>
            {a.coverage.status === "complete" ? `All ${a.coverage.ok.length + a.coverage.empty.length} retrievals completed${a.coverage.empty.length ? ` (${a.coverage.empty.length} confirmed empty)` : ""}.` : a.coverage.status === "none" ? "No retrieval log imported." : `Coverage unknown: ${a.coverage.failed.length} failed, ${a.coverage.notRun.length} not run.`}
          </p>
          {[...a.coverage.failed, ...a.coverage.notRun].map((r, n) => <p className="tf-meta" key={n}>{r.source} “{r.query}”: {r.status === "failed" ? "retrieval failed" : "not run"}{r.note ? `. ${r.note}` : ""}</p>)}
          <h3>Discarded</h3>
          {a.falsePositives.length ? (
            <ul className="ei-list" data-testid="discarded">
              {a.falsePositives.map((r) => (
                <li key={r.run + r.item.id}>
                  <span className="ei-chip" data-tone="bad">{r.item.relevance === "false_positive" ? "False positive" : "Off topic"}</span> {r.item.relevance_note || r.item.paraphrase} <Original r={r} />
                </li>
              ))}
            </ul>
          ) : <p className="tf-meta">Nothing discarded.</p>}
          <h3>Contrary evidence</h3>
          {contrary.length ? <ul className="ei-list" data-testid="contrary">{contrary.map(({ t, v }) => <li key={v.key}><span className="tf-meta">{human(t.theme)}</span><VoiceItem v={v} /></li>)}</ul> : <p className="tf-meta">None found in the imported runs.</p>}
        </article>

        <article className="tf-card ei-card" data-testid="catalogue">
          <p className="tf-eyebrow">What does the merchant already tell shoppers?</p>
          {a.catalogue.length ? (
            <ul className="ei-list">
              {a.catalogue.map((c) => (
                <li key={c.product + c.checked_at}>
                  <div className="tf-horizontal tf-wrap">
                    <strong className="tf-grow">{c.product}</strong>
                    <Badge tone={c.verified ? "healthy" : "watch"}>{c.verified ? "Verified page" : "Unverified"}</Badge>
                  </div>
                  <p className="tf-meta">Checked {day(c.checked_at)}{c.note ? ` · ${c.note}` : ""}</p>
                  <div className="ei-chips">{Object.entries(c.answers).map(([k, v]) => <span key={k} className="ei-chip" data-tone={v === "not_stated" ? "warn" : undefined}>{human(k)}: {PAGE[v]}</span>)}</div>
                  {c.url ? <a className="ei-a" href={c.url} target="_blank" rel="noopener noreferrer">Open product page</a> : null}
                </li>
              ))}
            </ul>
          ) : <p>No catalogue baseline imported. Merchant-specific conclusions stay provisional.</p>}
          <h3>Catalogue alone vs with external research</h3>
          <ul className="ei-list" data-testid="catalogue-vs-external">
            {themes.map((t) => (
              <li key={t.theme}>
                <strong>{human(t.theme)}</strong>: page {t.page.status === "gap_verified" ? "does not answer it (verified)" : t.page.status === "answered" ? "already answers it" : t.page.status === "partial" ? "partly answers it" : t.page.status === "unverified" ? "check is unverified" : "was not checked"}; research adds {t.buyerVoices.length} dated independent buyer voice{t.buyerVoices.length === 1 ? "" : "s"}{t.undatedVoices.length ? ` (plus ${t.undatedVoices.length} undated, not counted)` : ""}.
              </li>
            ))}
          </ul>
        </article>

        <article className="tf-card ei-card" data-testid="themes">
          <p className="tf-eyebrow">Why the rules say so</p>
          <ul className="ei-list">
            {themes.map((t) => (
              <li key={t.theme} data-theme={t.theme} data-outcome={t.outcome}>
                <div className="tf-horizontal tf-wrap"><strong className="tf-grow">{human(t.theme)}</strong><Badge tone={OUTCOME[t.outcome].tone}>{OUTCOME[t.outcome].label}</Badge></div>
                <p>{t.headline}</p>
                {t.reasons.map((r) => <p className="tf-meta" key={r}>{r}</p>)}
              </li>
            ))}
          </ul>
          <h3>Limitations</h3>
          {a.limitations.map((l) => <p className="tf-meta" key={l}>{l}</p>)}
        </article>
      </div>

      <article className="tf-card ei-card" data-testid="verdict-form">
        <p className="tf-eyebrow">Record your verdict</p>
        <div className="ei-form">
          <label>
            Finding
            <select aria-label="Finding" value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="">Whole investigation</option>
              {themes.map((t) => <option key={t.theme} value={t.theme}>{human(t.theme)} ({OUTCOME[t.outcome].label.toLowerCase()})</option>)}
            </select>
          </label>
          <div className="ei-verdicts" role="radiogroup" aria-label="Verdict">
            {(Object.keys(VERDICT) as Verdict[]).map((v) => (
              <label key={v}><input type="radio" name="verdict" value={v} checked={verdict === v} onChange={() => setVerdict(v)} />{VERDICT[v]}</label>
            ))}
          </div>
          <label>
            Reason
            <textarea aria-label="Reason" value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} placeholder="What in the evidence leads to this verdict?" />
          </label>
          {verdict === "propose_test" ? (
            <>
              <label>
                Primary outcome to measure
                <input aria-label="Primary outcome to measure" value={measure} maxLength={500} onChange={(e) => setMeasure(e.target.value)} placeholder="Fit-related inquiries per 100 product-page visits" />
              </label>
              <label>
                Comparison
                <input aria-label="Comparison" value={comparison} maxLength={500} onChange={(e) => setComparison(e.target.value)} placeholder="One SKU with a verified fit measurement vs its current page" />
              </label>
              <p className="tf-meta">Commercial impact stays unmeasured until a merchant-approved test runs. Listing previews belong to Storefront & Conversion.</p>
            </>
          ) : null}
          <Button variant="primary" loading={saving} disabled={reason.trim().length < 3 || (verdict === "propose_test" && (!measure.trim() || !theme))} onClick={() => void save()}>
            Save review
          </Button>
          {status ? <p role="status">{status}</p> : null}
        </div>
        {view.reviews.length ? (
          <>
            <h3>Review history</h3>
            <ul className="ei-list" data-testid="review-history">
              {view.reviews.map((r) => <li key={r.id}><span className="tf-meta">{new Date(r.created_at).toLocaleString()} · {human(r.theme)} · rules said {OUTCOME[r.analysis_outcome as ThemeOutcome]?.label.toLowerCase() || r.analysis_outcome}</span><p><strong>{VERDICT[r.verdict]}</strong>: {r.reason}</p></li>)}
            </ul>
          </>
        ) : null}
      </article>

      <article className="tf-card ei-card" data-testid="source-comparison">
        <p className="tf-eyebrow">Which source is worth checking again for this decision?</p>
        {sources.length ? (
          <div className="ei-table-wrap">
            <table className="ei-table">
              <thead><tr><th>Source</th><th>Hits reviewed</th><th>Comments reviewed</th><th>Relevant</th><th>Dated buyer voices</th><th>Only here</th><th>Themes only here</th><th>Discarded</th><th>Missing fields</th><th>Effort</th></tr></thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.source} data-source={s.source}>
                    <td><strong>{s.source}</strong>{s.failed ? <span className="ei-chip" data-tone="warn">{s.failed} failed</span> : null}</td>
                    <td>{s.hitsReviewed ?? "?"} of {s.hitsReturned ?? "?"}</td>
                    <td>{s.commentsReviewed ?? "?"} of {s.commentsAvailable ?? "?"}</td>
                    <td>{s.relevantItems}</td>
                    <td>{s.buyerVoices}</td>
                    <td>{s.uniqueVoices}</td>
                    <td className="ei-wrap">{s.uniqueThemes.map(human).join(", ") || "none"}</td>
                    <td>{s.falsePositives}</td>
                    <td className="ei-wrap">{s.missingFields.join(", ") || "none"}</td>
                    <td>{s.calls ?? "?"} calls · {s.minutes ?? "?"} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="tf-meta">Import a run to compare sources.</p>}
        <p className="tf-meta">Counts are for this decision and this sample only. “?” means the run did not record the figure.</p>
      </article>

      <ImportRun investigationId={inv.id} />
    </Screen>
  );
}
