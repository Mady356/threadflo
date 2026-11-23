"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Crop } from "@/components/vision/motif-identities/MotifIdentities";
import type { LinkState, ProductLinkRow, UnitQuantity, UnknownUnitRecord, summarizeCommerce } from "@/lib/vision/motif-commerce";
import type { RegionGeometry } from "@/lib/vision/region-geometry";
import { MotifPromotion } from "@/components/vision/motif-promotion/MotifPromotion";
import { syntheticPromotionView } from "@/lib/vision/motif-promotion-fixture";
import "@/components/vision/motif-identities/motif-identities.css";

export type CommerceView = {
  identity: { requested: string; historical: boolean; id: string; workingName: string; status: string; representative: { asset_id: string; geometry: RegionGeometry; description: string | null }[] };
  links: { canonicalId: string | null; rows: ProductLinkRow[]; unlinked: { association_id: string; binding: string; evidence_eligible: boolean; description: string | null }[] };
  commerce: ReturnType<typeof summarizeCommerce>;
  access: { sales: "permitted" | "not_permitted"; stock: "permitted" | "not_permitted" };
  period: { from: string; to: string };
  asOf: string;
  rules: string[];
  retrievalQuality: string;
};

type Pending = { summary: string; body: Record<string, unknown>; key: string };

const STATUS: Record<ProductLinkRow["status"], string> = {
  effective: "Approved product link", proposed: "Proposed, awaiting approval", rejected: "Rejected", unknown: "Marked unknown", withdrawn: "Withdrawn",
  stale: "Evidence changed since the decision. Re-review needed", unconfirmed: "Photographed for this product, not yet reviewed at product level",
  needs_review: "Needs review: decisions recorded under motifs that were later merged disagree. Not counted until a manager records one decision",
};
const REASONS: [keyof NonNullable<CommerceView["commerce"]["coverage"]["reasons"]>, string][] = [
  ["legacyWithoutVisit", "imported or legacy, with no product lines"],
  ["noProductLines", "have a sales visit but no product lines"],
  ["lineWithoutProduct", "have a line that names no product"],
  ["linesDoNotReconcile", "have line totals that do not add up to the invoice total"],
];
const ACTIONS: [LinkState, string][] = [["approved", "Approve link"], ["proposed", "Propose link"], ["rejected", "Reject"], ["unknown", "Mark unknown"], ["withdrawn", "Withdraw"]];

function daysAgo(days: number) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

const number = (value: number | null | undefined) => value === null || value === undefined ? "Not shown" : value.toLocaleString("en-IN");

// Each record without a unit is shown on its own and labelled; these quantities are never totalled or compared.
function UnknownUnits({ records, sales, stock, title }: { records: UnknownUnitRecord[]; sales: boolean; stock: boolean; title: string }) {
  const shown = records.filter(item => item.source === "sale_line" ? sales : stock);
  if (!shown.length) return null;
  return (
    <div className="gpc-note" role="note">
      <p>{title}: {shown.length} record{shown.length === 1 ? "" : "s"} with no recorded unit. Each quantity is in an unknown unit, so they are not added together or compared with sales or stock.</p>
      <ul>
        {shown.map(item => <li key={`${item.source}-${item.id}`}>{item.source === "sale_line"
          ? `Sale line on invoice ${item.invoiceNumber || item.invoiceId}: ${number(item.quantity)} (unit unknown), returned ${number(item.returned)} (unit unknown)`
          : `Stock record ${item.id.slice(0, 8)}: ${number(item.quantity)} (unit unknown), ${item.held ? "held" : "available"}`}</li>)}
      </ul>
    </div>
  );
}

// One row per recorded unit. Quantities in different units are never added together.
function UnitTable({ rows, caption, sales, stock }: { rows: UnitQuantity[]; caption: string; sales: boolean; stock: boolean }) {
  if (!rows.length) return <p className="gpc-note">No quantities with a recorded unit for {caption.toLowerCase()}.</p>;
  return (
    <table className="mid-units">
      <caption>{caption}</caption>
      <thead><tr><th scope="col">Unit</th>{sales ? <><th scope="col">Sold</th><th scope="col">Returned</th><th scope="col">Net</th></> : null}{stock ? <><th scope="col">Available</th><th scope="col">Held</th></> : null}</tr></thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.unit}>
            <th scope="row">{row.unit}</th>
            {sales ? <><td>{number(row.sold)}</td><td>{number(row.returned)}</td><td>{number(row.net)}</td></> : null}
            {stock ? <><td>{number(row.available)}</td><td>{number(row.held)}</td></> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// promotion: Phase 6B, shown only when its server flag is on ("preview" uses synthetic data).
export function MotifCommerce({ entityId = "", identityId = "", preview = null, promotion = "off" }: { entityId?: string; identityId?: string; preview?: CommerceView | null; promotion?: "off" | "live" | "preview" }) {
  const [view, setView] = useState<CommerceView | null>(preview);
  const [from, setFrom] = useState(preview?.period.from || daysAgo(90));
  const [to, setTo] = useState(preview?.period.to || daysAgo(0));
  const [loading, setLoading] = useState(!preview && Boolean(entityId && identityId));
  const [message, setMessage] = useState(preview ? "Synthetic preview. Nothing here is a business record and nothing is saved." : entityId && identityId ? "" : "Open a branch and a confirmed motif identity first.");
  const [rationale, setRationale] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (pending) confirmRef.current?.focus(); }, [pending]);

  const load = useCallback(async () => {
    if (preview || !entityId || !identityId) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/vision/motif-commerce?entity=${encodeURIComponent(entityId)}&identity=${encodeURIComponent(identityId)}&from=${from}&to=${to}`);
      const payload = await response.json();
      if (!response.ok) { setView(null); setMessage(payload.error || "Product links could not be read."); return; }
      setView(payload);
      setMessage("");
    } catch {
      setMessage("Product links could not be read. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [entityId, identityId, from, to, preview]);

  useEffect(() => { void load(); }, [load]);

  function ask(row: ProductLinkRow, state: LinkState) {
    const evidence = row.decision ? row.evidence.find(item => item.association_id === row.decision!.evidence_association_id) || row.evidence[0] : row.evidence[0];
    if (!evidence || !view) return;
    const name = row.product?.title || row.productId.slice(0, 8);
    setPending({
      summary: `${ACTIONS.find(([value]) => value === state)![1]} for "${name}" and motif "${view.identity.workingName}". ${row.status === "needs_review" ? " This replaces all the disagreeing decisions, which stay in the history." : ""} This records a research decision only. It does not change the product, stock, sales or accounting.`,
      body: { entityId, state, productId: row.productId, identityId: view.identity.id, associationId: evidence.association_id, expectedDecisionId: row.decision?.id, rationale: rationale || undefined },
      key: crypto.randomUUID(),
    });
  }

  async function commit() {
    if (!pending) return;
    if (preview) { setMessage("Synthetic preview. The decision was not saved."); setPending(null); return; }
    setSaving(true);
    try {
      const response = await fetch("/api/vision/motif-commerce", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...pending.body, idempotencyKey: pending.key }) });
      const payload = await response.json();
      if (response.status === 409) { setMessage(payload.error); setPending(null); await load(); return; }
      if (!response.ok) { setMessage(payload.error || "The decision was not saved. Try again."); return; }
      setPending(null);
      setRationale("");
      setMessage("Saved. The decision is recorded with its evidence.");
      await load();
    } catch {
      setMessage("The decision was not saved. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const crop = view?.identity.representative[0];
  const totals = view?.commerce.totals;
  const coverage = view?.commerce.coverage;
  const lowerBound = coverage?.status === "incomplete";
  const salesShown = view?.access.sales === "permitted";
  const stockShown = view?.access.stock === "permitted";
  return (
    <main className="gpc mid">
      <header className="gpc-top"><p className="gpc-kicker">Motif in records</p><h1>{view ? view.identity.workingName : "Motif products and recorded sales"}</h1></header>
      <p className="gpc-note">A motif link is a reviewed research decision about one product. It does not change product attributes, stock, invoices or accounting. Shared motifs show association in records, not that a motif caused a sale. Motif retrieval quality: {view?.retrievalQuality || "NOT_EVALUATED"}.</p>
      {message ? <p className="gpc-note" role="status">{message}</p> : null}
      {loading ? <p className="gpc-note" role="status">Loading products and records.</p> : null}

      {view ? (
        <>
          <section aria-labelledby="commerce-identity">
            <h2 id="commerce-identity">Motif</h2>
            {view.identity.historical ? <p className="gpc-note">You opened an identity that was merged. Showing the surviving identity.</p> : null}
            {crop ? <div className="gpc-region-list"><Crop assetId={crop.asset_id} geometry={crop.geometry} label={crop.description || "Representative reviewed crop"} /></div> : <p className="gpc-note">No accepted crop is currently eligible to represent this motif.</p>}
            <p className="gpc-note">Status {view.identity.status}. ID {view.identity.id}.</p>
          </section>

          <section aria-labelledby="commerce-period">
            <h2 id="commerce-period">Recorded activity</h2>
            <div className="gpc-actions">
              <label>From <input type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} /></label>
              <label>To <input type="date" value={to} min={from} onChange={event => setTo(event.target.value)} /></label>
            </div>
            <p className="gpc-note">Across {totals?.productCount || 0} approved product{totals?.productCount === 1 ? "" : "s"}, {view.period.from} to {view.period.to}, as of {new Date(view.asOf).toLocaleString()}.</p>
            {coverage?.status === "incomplete" && coverage.reasons ? (
              <div className="gpc-note" role="note">
                <p><strong>Sales coverage is incomplete.</strong> {coverage.unattributedInvoices} issued invoice{coverage.unattributedInvoices === 1 ? "" : "s"} in this period cannot be attributed to products, so sales below are at least these figures, from {coverage.reconciledInvoices} reconciled invoice{coverage.reconciledInvoices === 1 ? "" : "s"} only. Missing activity is not counted as zero.</p>
                <ul>{REASONS.filter(([key]) => coverage.reasons![key]).map(([key, label]) => <li key={key}>{coverage.reasons![key]} {label}</li>)}</ul>
              </div>
            ) : null}
            {coverage?.status === "complete" ? <p className="gpc-note">Sales coverage is complete: every issued invoice in this period reconciles to its product lines.</p> : null}
            {salesShown ? (
              <ul>
                <li>Issued invoices with these products: {lowerBound ? "at least " : ""}{number(totals?.invoices)}</li>
                <li>Gross recorded line value incl. tax, before returns: {totals?.grossLineValue === null || totals?.grossLineValue === undefined ? "Not shown" : `${lowerBound ? "at least " : ""}₹${totals.grossLineValue.toLocaleString("en-IN")}`}</li>
              </ul>
            ) : <p className="gpc-note">Your role cannot view sales in this branch.</p>}
            {stockShown ? null : <p className="gpc-note">Your role cannot view stock in this branch.</p>}
            {totals && (salesShown || stockShown) ? <UnitTable rows={totals.quantities} caption={`Quantities by unit${lowerBound && salesShown ? " (sales are a lower bound)" : ""}`} sales={salesShown} stock={stockShown} /> : null}
            {totals && totals.recordedUnits > 1 ? <p className="gpc-note">These products are recorded in {totals.recordedUnits} different units, so there is no single quantity total.</p> : null}
            {totals ? <UnknownUnits records={totals.unitNotRecorded.records} sales={salesShown} stock={stockShown} title="Unit not recorded" /> : null}
            {stockShown ? <p className="gpc-note">Available means in stock in this branch now with no reservation or condition hold; held is reserved or condition-flagged.</p> : null}
          </section>

          <section aria-labelledby="commerce-products">
            <h2 id="commerce-products">Products photographed with this motif</h2>
            {!view.links.rows.length ? <p className="gpc-note">No accepted crop of this motif was captured for a product in this branch.</p> : null}
            <label>Reason (required to reject, withdraw or resolve a disagreement) <input value={rationale} maxLength={280} onChange={event => setRationale(event.target.value)} /></label>
            <ul>
              {view.links.rows.map(row => {
                const figures = view.commerce.products[row.productId];
                return (
                  <li key={row.productId}>
                    <h3>{row.product?.title || "Product unavailable"}{row.product?.internal_code ? ` · ${row.product.internal_code}` : ""}</h3>
                    <p className="gpc-note">{STATUS[row.status]}. Product ID {row.productId}. {row.evidence.length} reviewed crop{row.evidence.length === 1 ? "" : "s"} captured for it.{row.movedFromBranch ? " This product is now held by another branch; only this branch's records are shown." : ""}</p>
                    {row.status === "needs_review" ? (
                      <ul>{row.conflicts.map(item => <li key={item.id} className="gpc-note">{item.state} by {item.decided_role} on {new Date(item.decided_at).toLocaleString()}, under motif &quot;{item.proposed_value.workingName}&quot;{item.rationale ? `. ${item.rationale}` : ""}</li>)}</ul>
                    ) : row.decision ? <p className="gpc-note">Decision {row.decision.state} by {row.decision.decided_role} on {new Date(row.decision.decided_at).toLocaleString()}{row.decision.rationale ? `. ${row.decision.rationale}` : ""}. Product version: not tracked.</p> : null}
                    {row.status === "effective" && figures ? <>
                      <p className="gpc-note">Invoices {salesShown && lowerBound ? "at least " : ""}{number(figures.invoices)}.</p>
                      <UnitTable rows={figures.quantities} caption={`${row.product?.title || "Product"} by unit`} sales={salesShown} stock={stockShown} />
                      <UnknownUnits records={figures.unitNotRecorded} sales={salesShown} stock={stockShown} title={`${row.product?.title || "Product"}, unit not recorded`} />
                    </> : null}
                    <div className="gpc-actions">
                      {ACTIONS.filter(([state]) => row.status === "needs_review" ? state !== "withdrawn" : state !== row.decision?.state && (state !== "withdrawn" || row.decision?.state === "approved" || row.decision?.state === "proposed")).map(([state, label]) => (
                        <button key={state} type="button" disabled={!row.evidence.length || ((row.status === "needs_review" || state === "rejected" || state === "withdrawn") && !rationale.trim())} onClick={() => ask(row, state)}>{row.status === "needs_review" ? `Resolve: ${label.toLowerCase()}` : label}</button>
                      ))}
                    </div>
                    {promotion !== "off" ? <MotifPromotion entityId={entityId} productId={row.productId} decisionId={row.decision?.id ?? null} requestable={row.status === "effective" && Boolean(row.decision)} productName={row.product?.title || row.productId} preview={promotion === "preview" ? syntheticPromotionView(row.productId) : null} /> : null}
                  </li>
                );
              })}
            </ul>
            {view.links.unlinked.length ? <p className="gpc-note">{view.links.unlinked.length} accepted crop{view.links.unlinked.length === 1 ? " is" : "s are"} not linked to a product: not captured for a product, the product is unavailable, or the evidence is no longer eligible. They do not join any records.</p> : null}
          </section>

          <section aria-labelledby="commerce-rules">
            <h2 id="commerce-rules">How these figures are counted</h2>
            <ul>{view.rules.map(rule => <li key={rule} className="gpc-note">{rule}</li>)}</ul>
          </section>
        </>
      ) : null}

      {pending ? (
        <section role="dialog" aria-modal="false" aria-labelledby="commerce-confirm" className="mid-confirm">
          <h2 id="commerce-confirm">Confirm decision</h2>
          <p>{pending.summary}</p>
          <div className="gpc-actions">
            <button ref={confirmRef} type="button" className="gpc-primary" disabled={saving} onClick={() => void commit()}>{saving ? "Saving" : "Confirm"}</button>
            <button type="button" disabled={saving} onClick={() => setPending(null)}>Cancel</button>
          </div>
        </section>
      ) : null}
    </main>
  );
}
