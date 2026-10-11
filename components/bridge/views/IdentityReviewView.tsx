"use client";

import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { identityReviewState, SourceRecord } from "@/lib/bridge/identity-review";
import { AutoRefresh, Drawer, PageHeader, useAction } from "../ui";

type ReviewState = Awaited<ReturnType<typeof identityReviewState>>;
type Choice = { id: string; name: string };
const kinds = [{ kind: "product", label: "Stock items" }, { kind: "supplier", label: "Suppliers" }, { kind: "customer", label: "Customers" }] as const;

function IdentityDecision({ record, connectionId, onClose }: { record: SourceRecord; connectionId: string; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [error, setError] = useState("");
  const [canonicalId, setCanonicalId] = useState("");
  const [decision, setDecision] = useState("linked");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  const { run, pending } = useAction();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/bridge/identities/search?kind=${record.kind}&q=${encodeURIComponent(search)}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Search unavailable");
        setChoices(data); setError("");
      } catch (e) { if (!controller.signal.aborted) { setChoices([]); setError(e instanceof Error ? e.message : "Search unavailable"); } }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [record.kind, search]);
  return <Drawer title="Review matching records" onClose={onClose}>
    <div className="br-form">
      <div className="br-callout">Similar names alone are not proof that two records are identical.</div>
      <div className="br-card pad"><p className="br-subtle">TallyPrime source record</p><h2 className="br-h3">{record.evidence.name}</h2><p className="br-muted">GUID {record.source_id} · version {record.source_version}</p>{record.evidence.gstin ? <p>GSTIN {record.evidence.gstin}</p> : null}{record.evidence.unit ? <p>Unit {record.evidence.unit}</p> : null}</div>
      <label className="br-field"><span>Find an existing Threadflo {record.kind}</span><input className="br-input" value={search} placeholder="Search existing records…" onChange={e => setSearch(e.target.value)} /></label>
      {error ? <p role="alert">{error}</p> : null}
      <label className="br-field"><span>Canonical record (up to 25 search results)</span><select className="br-select" value={canonicalId} onChange={e => { setCanonicalId(e.target.value); setConfirm(false); }}><option value="">Choose only after verifying identity</option>{choices.map(c => <option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</select></label>
      <label><input type="radio" name="identity-decision" checked={decision === "linked"} onChange={() => { setDecision("linked"); setConfirm(false); }} /> Link these as one {record.kind}</label>
      <label><input type="radio" name="identity-decision" checked={decision === "excluded"} onChange={() => { setDecision("excluded"); setConfirm(false); }} /> Keep separate; exclude from this baseline</label>
      <p className="br-subtle">Both original records and identifiers are preserved. This does not import opening balances or historical stock/payment movements.</p>
      <label className="br-field"><span>Verification or exclusion reason</span><textarea className="br-input" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
      <label><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> I verified this decision; the approved identity cannot be silently reassigned.</label>
      <button className="br-btn primary" disabled={!confirm || note.trim().length < 3 || (decision === "linked" && !canonicalId) || !!pending} onClick={async () => { const saved = await run(`/api/bridge/erp/${connectionId}/identities`, { action: "review", recordId: record.id, canonicalId, decision, note, confirm }, { success: "Identity decision saved" }); if (saved) onClose(); }}>Save decision and continue</button>
    </div>
  </Drawer>;
}

export function IdentityReviewView({ connectionId, state, canReview }: { connectionId: string; state: ReviewState; canReview: boolean }) {
  const [selected, setSelected] = useState<SourceRecord | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const { run, pending } = useAction();
  const editable = canReview && state.databaseAvailable;
  const allReviewed = state.snapshots.length === 3 && state.pending === 0;
  return <><AutoRefresh /><PageHeader title="Preview your existing records" subtitle="Nothing has been changed yet. Review identity matches before importing." back={{ href: `/erp/${connectionId}`, label: "Connection" }} />
    <div className="br-callout"><ShieldCheck size={20} /><div><strong>TallyPrime read-only discovery</strong><p>{state.company} · {state.companyGuid ? `Company GUID ${state.companyGuid}` : "Company GUID not verified yet"}. Your original Tally records remain unchanged.</p></div></div>
    <section><h2 className="br-h3" style={{ marginBottom: 12 }}>Records found</h2><div className="br-card br-table-wrap"><table className="br-table"><thead><tr><th>Type</th><th>Found</th><th>Review</th></tr></thead><tbody>{kinds.map(k => { const snapshot = state.snapshots.find(s => s.kind === k.kind); return <tr key={k.kind}><td>{k.label}</td><td>{snapshot ? snapshot.count : "Not read"}</td><td>{snapshot ? `${state.rows.filter(r => r.kind === k.kind && r.decision === "pending").length} pending in this view` : "Read first"}</td></tr>; })}</tbody></table></div></section>
    <div className="br-actions"><button className="br-btn" disabled={!editable || !state.companyGuid || !!pending} onClick={() => run(`/api/bridge/erp/${connectionId}/identities`, { action: "fetch" }, { success: "Read-only master collections queued" })}>Read existing records</button></div>
    {!state.databaseAvailable ? <p className="br-subtle">Local UI demo. Reading real records and approving identities require the canonical database and a verified company.</p> : null}
    <section className="br-card"><table className="br-table"><thead><tr><th>Source record</th><th>Decision</th><th>Action</th></tr></thead><tbody>{state.rows.map(r => <tr key={r.id}><td><strong>{r.evidence.name}</strong><div className="br-subtle">{r.kind} · version {r.source_version}</div></td><td>{r.decision}</td><td><button className="br-btn sm" disabled={!editable || r.decision !== "pending"} onClick={() => setSelected(r)}>Review</button></td></tr>)}{!state.rows.length ? <tr><td colSpan={3}>No source records staged yet. This is not a claim that Tally has no records.</td></tr> : null}</tbody></table></section>
    {state.total > state.rows.length ? <p className="br-muted">Showing {state.rows.length} of {state.total}, with pending decisions first. {state.pending} remain across all records. Saved decisions make room for the next records.</p> : null}
    <section className="br-card pad br-form"><h2 className="br-h3">Reconciliation baseline</h2><p>Approve the reviewed master identities. Historical balances, provider write permissions and automatic two-way sync are separate checks; they are not enabled by this approval.</p>{state.baseline ? <p>Last identity baseline approved {new Date(state.baseline.approved_at).toLocaleString()}.</p> : null}<label><input type="checkbox" checked={confirmed} disabled={!editable || !allReviewed} onChange={e => setConfirmed(e.target.checked)} /> I reviewed all current source identities and exclusions.</label><div><button className="br-btn primary" disabled={!editable || !allReviewed || !confirmed || !!pending} onClick={() => run(`/api/bridge/erp/${connectionId}/identities`, { action: "approve_baseline", confirm: true }, { success: "Identity baseline recorded; automatic writes remain disabled" })}>Approve identity baseline</button></div></section>
    {selected ? <IdentityDecision key={selected.id} record={selected} connectionId={connectionId} onClose={() => setSelected(null)} /> : null}
  </>;
}
