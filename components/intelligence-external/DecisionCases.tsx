import Link from "next/link";
import { Badge, Screen } from "@/components/threadflo/ui";
import type { DecisionCase, DecisionPack, Explanation, Fact } from "@/lib/intelligence/decisions/contracts";
import "./external-intelligence.css";
import "./decision-cases.css";

/**
 * Founder-only, read-only view of combined decision investigations. There are
 * no buttons that act: suggested actions are shown as text for the owner.
 */

const STATUS: Record<DecisionCase["answer"]["status"], { label: string; tone: "healthy" | "watch" | "neutral" }> = {
  supported: { label: "Supported", tone: "healthy" },
  tentative: { label: "Tentative", tone: "watch" },
  insufficient: { label: "Cannot answer yet", tone: "neutral" },
};
const PROVENANCE: Record<Fact["provenance"], { label: string; tone?: string }> = {
  synthetic_internal: { label: "Synthetic merchant record", tone: "warn" },
  observed_public_listing: { label: "Observed public listing" },
  official_public_statistic: { label: "Official public statistic" },
  synthetic_external: { label: "Synthetic external", tone: "warn" },
};
const BASIS: Record<Fact["basis"], string> = {
  customer_demand: "Customer demand",
  customer_behaviour: "Customer behaviour",
  operations: "Operations",
  financial: "Financial",
  presentation: "Presentation",
  competitive_observation: "Competitive observation (not demand)",
  public_context: "Area context (not customers)",
};
const EXPL: Record<Explanation["status"], { label: string; tone?: string }> = {
  leading: { label: "Leading", tone: "buyer" },
  plausible: { label: "Plausible" },
  weak: { label: "Weak", tone: "warn" },
  ruled_out: { label: "Ruled out", tone: "bad" },
};

const QUESTIONS = [
  "Should I reorder this product?",
  "Am I losing sales because of missing inventory?",
  "Is my pricing competitive?",
  "Which colours and designs should I introduce?",
  "Where should I advertise?",
  "Which products deserve better photographs or descriptions?",
  "Why has a product's performance declined?",
  "Which inventory is tying up cash unnecessarily?",
];

export function DecisionList({ pack }: { pack: DecisionPack }) {
  return (
    <Screen title="Decision investigations" back="/internal/intelligence/external" className="ei-decision">
      <p className="tf-meta">Founder only · read only. Each investigation combines a merchant&apos;s own records with independently collected external information. Nothing here changes merchant records or acts on a recommendation.</p>
      <div className="ei-synthetic" data-testid="evidence-note">{pack.evidence_note}</div>
      {pack.guard.length ? <div className="tf-card ei-card" role="alert"><strong>Evidence rule problems</strong><ul>{pack.guard.map((g) => <li key={g.case}>{g.case}: {g.problems.join("; ")}</li>)}</ul></div> : null}
      {pack.businesses.map((b) => (
        <section key={b.id} className="tf-stack" data-testid={`business-${b.id}`}>
          <article className="tf-card ei-card">
            <div className="tf-horizontal tf-wrap"><strong className="tf-grow">{b.label}</strong><Badge tone="watch">Synthetic merchant</Badge></div>
            <p className="tf-meta">{b.description}</p>
            <div className="ei-chips">{b.integrations.map((i) => <span key={i} className="ei-chip">{i}</span>)}</div>
          </article>
          {pack.cases.filter((c) => c.business.id === b.id).map((c) => (
            <Link key={c.slug} href={`/internal/intelligence/external/decisions/${c.slug}`} className="tf-card ei-card" style={{ display: "block", color: "inherit" }} data-testid={`case-${c.slug}`}>
              <div className="tf-horizontal tf-wrap">
                <span className="tf-eyebrow tf-grow">Question {c.number} · {QUESTIONS[c.number - 1]}</span>
                <Badge tone={STATUS[c.answer.status].tone}>{STATUS[c.answer.status].label}</Badge>
              </div>
              <h2>{c.question}</h2>
              <p>{c.answer.headline}</p>
              <p className="tf-meta">{c.internal_facts.length} internal facts · {c.external_facts.length} external facts · confidence {c.confidence.level}</p>
            </Link>
          ))}
        </section>
      ))}
    </Screen>
  );
}

function Facts({ facts, empty }: { facts: Fact[]; empty: string }) {
  if (!facts.length) return <p className="tf-meta">{empty}</p>;
  return (
    <ul className="ei-list">
      {facts.map((f) => (
        <li key={f.id} data-testid={`fact-${f.id}`} data-basis={f.basis} data-provenance={f.provenance}>
          <p>{f.statement}</p>
          <div className="ei-chips">
            <span className="ei-chip">{f.id}</span>
            <span className="ei-chip" data-tone={PROVENANCE[f.provenance].tone}>{PROVENANCE[f.provenance].label}</span>
            <span className="ei-chip" data-tone={f.basis === "customer_demand" ? "buyer" : undefined}>{BASIS[f.basis]}</span>
            <span className="ei-chip" data-tone={f.freshness.status === "stale" ? "bad" : f.freshness.status === "aging" ? "warn" : undefined} title={f.freshness.rule}>{f.freshness.status} · {f.source.vintage ? `vintage ${f.source.vintage}` : `${f.freshness.age_days} d old`}</span>
          </div>
          {/^https?:\/\//.test(f.source.ref) ? <a className="ei-a" href={f.source.ref} target="_blank" rel="noopener noreferrer nofollow">{f.source.label}</a> : <p className="tf-meta">{f.source.label} · {f.source.ref}</p>}
        </li>
      ))}
    </ul>
  );
}

function Sources({ c }: { c: DecisionCase }) {
  const all = [...c.internal_facts, ...c.external_facts];
  const by = new Map<string, Fact[]>();
  for (const f of all) by.set(`${f.source.label}|${f.source.ref}`, [...(by.get(`${f.source.label}|${f.source.ref}`) ?? []), f]);
  return (
    <div className="ei-table-wrap">
      <table className="ei-table" data-testid="sources">
        <thead><tr><th>Source</th><th>Kind</th><th>Observed</th><th>Freshness</th><th>Method</th></tr></thead>
        <tbody>
          {[...by.values()].map((fs) => {
            const f = fs[0];
            return (
              <tr key={f.source.label + f.source.ref}>
                <td className="ei-wrap">{f.source.label}</td>
                <td>{PROVENANCE[f.provenance].label}</td>
                <td>{f.source.vintage ? `vintage ${f.source.vintage}` : f.source.observed_at.slice(0, 16).replace("T", " ") + " UTC"}</td>
                <td>{f.freshness.status}</td>
                <td className="ei-wrap">{f.source.method}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function DecisionView({ c, problems, note }: { c: DecisionCase; problems: string[]; note: string }) {
  const s = STATUS[c.answer.status];
  return (
    <Screen title={`Question ${c.number}`} back="/internal/intelligence/external/decisions" detail className="ei-decision">
      <div className="ei-synthetic">{c.business.label}: {note}</div>
      {problems.length ? <div className="tf-card ei-card" role="alert" data-testid="rule-problems"><strong>This investigation breaks the evidence rules</strong><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}
      <div className="ei-grid">
        <article className="tf-card ei-card" data-testid="question">
          <p className="tf-eyebrow">Commercial question</p>
          <h2>{c.question}</h2>
          <div className="tf-horizontal tf-wrap"><Badge tone={s.tone}>{s.label}</Badge><Badge tone="neutral">{`Confidence: ${c.confidence.level}`}</Badge></div>
          <p className="ei-outcome" data-testid="headline">{c.answer.headline}</p>
          <p className="tf-meta">Scope: {c.scope} · as of {c.as_of.slice(0, 10)} · {c.business.integrations.join(", ")}</p>
        </article>
        <div className="ei-grid ei-two">
          <article className="tf-card ei-card" data-testid="internal-facts">
            <p className="tf-eyebrow">Observed internal facts</p>
            <Facts facts={c.internal_facts} empty="No internal facts." />
          </article>
          <article className="tf-card ei-card" data-testid="external-facts">
            <p className="tf-eyebrow">Observed external facts</p>
            <p className="tf-meta">Competitor listings show what is offered, never what customers want. Area statistics describe places, never customers.</p>
            <Facts facts={c.external_facts} empty="No external evidence was available for this question; see Missing information." />
          </article>
        </div>
        <article className="tf-card ei-card" data-testid="sources-card">
          <p className="tf-eyebrow">Evidence sources and freshness</p>
          <Sources c={c} />
        </article>
        <article className="tf-card ei-card" data-testid="calculations">
          <p className="tf-eyebrow">Calculations</p>
          <div className="ei-table-wrap">
            <table className="ei-table">
              <thead><tr><th>Id</th><th>Calculation</th><th>Formula</th><th>Result</th></tr></thead>
              <tbody>{c.calculations.map((k) => (
                <tr key={k.id}><td>{k.id}</td><td className="ei-wrap">{k.label}{k.note ? <><br /><span className="tf-meta">{k.note}</span></> : null}</td><td className="ei-wrap">{k.formula}</td><td>{k.result === null ? "n/a" : k.result.toLocaleString("en-IN")} {k.unit}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </article>
        <div className="ei-grid ei-two">
          <article className="tf-card ei-card" data-testid="assumptions">
            <p className="tf-eyebrow">Assumptions</p>
            <ul className="ei-list">{c.assumptions.map((a) => <li key={a}><p>{a}</p></li>)}</ul>
          </article>
          <article className="tf-card ei-card" data-testid="explanations">
            <p className="tf-eyebrow">Competing explanations</p>
            <ul className="ei-list">{c.explanations.map((e) => (
              <li key={e.id}>
                <p>{e.statement}</p>
                <div className="ei-chips">
                  <span className="ei-chip" data-tone={EXPL[e.status].tone}>{EXPL[e.status].label}</span>
                  <span className="ei-chip">{e.claim} claim</span>
                  {e.supported_by.length ? <span className="ei-chip">for: {e.supported_by.join(", ")}</span> : <span className="ei-chip" data-tone="warn">no supporting evidence</span>}
                  {e.weakened_by.length ? <span className="ei-chip" data-tone="bad">against: {e.weakened_by.join(", ")}</span> : null}
                </div>
              </li>
            ))}</ul>
          </article>
        </div>
        <div className="ei-grid ei-two">
          <article className="tf-card ei-card" data-testid="missing">
            <p className="tf-eyebrow">Missing information</p>
            <ul className="ei-list">{c.missing.map((m) => (
              <li key={m.what}><p><strong>{m.what}</strong>{m.blocking ? <span className="ei-chip" data-tone="bad" style={{ marginLeft: 6 }}>blocks an answer</span> : null}</p><p className="tf-meta">{m.why_it_matters}</p><p className="tf-meta">How to get it: {m.how_to_get}</p></li>
            ))}</ul>
          </article>
          <article className="tf-card ei-card" data-testid="confidence">
            <p className="tf-eyebrow">Confidence and uncertainty</p>
            <p className="ei-outcome">{c.confidence.level}</p>
            <ul className="ei-list">{c.confidence.reasons.map((r) => <li key={r}><p>{r}</p></li>)}</ul>
            <p className="tf-meta">{c.confidence.uncertainty}</p>
          </article>
        </div>
        <article className="tf-card ei-card" data-testid="action">
          <p className="tf-eyebrow">Suggested reversible action (not executed)</p>
          {c.action ? <>
            <p className="ei-outcome">{c.action.statement}</p>
            <p className="tf-meta">Undo: {c.action.how_to_undo} · Needs the owner&apos;s approval · Threadflo has not done this.</p>
          </> : <p>No action until the missing information is available.</p>}
          <h3>Expected measurable outcome</h3>
          {c.expected_outcome ? <div className="ei-numbers">
            <div><span>Metric</span><b style={{ fontSize: 14 }}>{c.expected_outcome.metric}</b></div>
            <div><span>Baseline</span><b style={{ fontSize: 14 }}>{c.expected_outcome.baseline}</b></div>
            <div><span>Expected</span><b style={{ fontSize: 14 }}>{c.expected_outcome.expected}</b></div>
            <div><span>Window</span><b style={{ fontSize: 14 }}>{c.expected_outcome.window}</b></div>
          </div> : <p className="tf-meta">None.</p>}
          <h3>How the outcome will be evaluated</h3>
          <p>{c.evaluation.method}</p>
          <p className="tf-meta">Comparison: {c.evaluation.comparison}</p>
          <p className="tf-meta">Success rule: {c.evaluation.success_rule}</p>
          <p className="tf-meta">Review after: {c.evaluation.review_after}</p>
        </article>
      </div>
    </Screen>
  );
}
