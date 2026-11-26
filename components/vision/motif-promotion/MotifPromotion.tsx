"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Promotion, PromotionStatus } from "@/lib/vision/motif-promotion";

type Region = { region_id: string; kind: string };
type ProfileSummary = {
  id: string; line: string; revision: number; subject: { scope: string; variant: string | null; lot: string | null; piece: string | null };
  components: { component_id: string; category: string; role: string; regions: Region[] }[];
  accepted: { componentId: string; regionId: string | null; attribute: string; observationId: string; value: unknown }[];
};
export type PromotionView = {
  entityId: string;
  profiles: ProfileSummary[];
  promotions: (Promotion & { derived: { status: PromotionStatus; reason: string | null } })[];
  attributes: { key: string; values: string[] }[];
  viewer: { userId: string; canRequest: boolean; canReview: boolean };
};
type Pending = { summary: string; body: Record<string, unknown>; key: string };

const ATTRIBUTE: Record<string, string> = { "motif.family": "Motif family", "pattern.family": "Visible pattern" };
const STATUS: Record<PromotionStatus, string> = {
  requested: "Waiting for an independent reviewer",
  stale: "Stale: the evidence or the Passport changed after the request. It cannot be approved",
  rejected: "Rejected",
  applied: "Accepted into the Passport and still the accepted value",
  needs_review: "Still the accepted Passport value, but its motif evidence has changed since. Review it: reverse it here or correct it in the Passport. Nothing was removed automatically",
  superseded: "No longer the accepted value: a person changed this field in the Passport after the promotion. Nothing was restored or removed automatically",
  reversed: "Reversed by a correcting Passport review",
};
const EVENT: Record<string, string> = { requested: "requested", approved: "approved", applied: "applied to the Passport", rejected: "rejected", stale: "found stale", reversed: "reversed" };
const words = (value: unknown) => Array.isArray(value) ? value.map(item => String(item).replace(/_/g, " ")).join(", ") : value === null || value === undefined ? "Nothing accepted" : String(value);
const scope = (componentId: string, regionId: string | null) => regionId ? `${componentId} · ${regionId.replace(/_/g, " ")}` : `${componentId} · whole part`;
const profileLabel = (profile: ProfileSummary) => `${profile.subject.scope}${profile.subject.variant ? ` ${profile.subject.variant}` : ""}${profile.subject.lot ? ` · lot ${profile.subject.lot}` : ""}${profile.subject.piece ? ` · piece ${profile.subject.piece}` : ""} (${profile.line})`;

// requestable: the Phase 6A link is effective now. Otherwise only earlier promotions are shown, still reviewable and correctable.
// standalone: opened from the Product Passport for one product, outside any motif row.
export function MotifPromotion({ entityId = "", productId, decisionId, productName, requestable, standalone = false, preview = null }: { entityId?: string; productId: string; decisionId: string | null; productName: string; requestable: boolean; standalone?: boolean; preview?: PromotionView | null }) {
  const [view, setView] = useState<PromotionView | null>(preview);
  const [loading, setLoading] = useState(!preview);
  const [message, setMessage] = useState("");
  const [profileId, setProfileId] = useState(preview?.profiles.length === 1 ? preview.profiles[0].id : "");
  const [part, setPart] = useState("");
  const [attribute, setAttribute] = useState("motif.family");
  const [values, setValues] = useState<string[]>([]);
  const [rationale, setRationale] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (pending) confirmRef.current?.focus(); }, [pending]);

  const load = useCallback(async () => {
    if (preview) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/vision/motif-promotions?${entityId ? `entity=${encodeURIComponent(entityId)}&` : ""}product=${encodeURIComponent(productId)}`);
      const payload = await response.json();
      if (!response.ok) { setView(null); setMessage(payload.error || "Passport promotions could not be read."); return; }
      setView(payload);
      setMessage("");
      if (payload.profiles.length === 1) setProfileId(payload.profiles[0].id);
    } catch {
      setMessage("Passport promotions could not be read. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [entityId, productId, preview]);
  useEffect(() => { void load(); }, [load]);

  async function commit() {
    if (!pending) return;
    if (preview) { setMessage("Synthetic preview. Nothing was saved."); setPending(null); return; }
    setSaving(true);
    try {
      const response = await fetch("/api/vision/motif-promotions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...pending.body, idempotencyKey: pending.key }) });
      const payload = await response.json();
      if (response.status === 409) { setMessage(payload.error); setPending(null); await load(); return; }
      if (!response.ok) { setMessage(payload.error || "Not saved. Try again."); return; }
      const last = payload.saved?.events?.at(-1);
      setMessage(last?.state === "stale" ? `Not applied: the request was stale (${String(last.reason || "").replace(/_/g, " ")}). It is recorded as stale.` : "Saved and recorded in the promotion history.");
      setPending(null);
      setRationale("");
      setValues([]);
      await load();
    } catch {
      setMessage("Not saved. Check the connection and try again; retrying is safe.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return requestable || standalone ? <p className="gpc-note" role="status">Loading Passport profiles.</p> : null;
  if (!view) return message ? <p className="gpc-note" role="status">{message}</p> : null;
  const profile = view.profiles.find(item => item.id === profileId) || null;
  const [componentId, regionId] = part ? JSON.parse(part) as [string, string | null] : ["", null];
  const current = profile?.accepted.find(item => item.componentId === componentId && item.regionId === regionId && item.attribute === attribute) || null;
  const options = view.attributes.find(item => item.key === attribute)?.values || [];
  const promotions = view.promotions.filter(item => item.product_id === productId);
  // A row whose link is not effective stays quiet unless it has promotion history to review.
  if (!requestable && !standalone && !promotions.length) return null;
  const canRequest = requestable && Boolean(decisionId) && view.viewer.canRequest;

  function ask() {
    if (!profile || !componentId || !values.length || !rationale.trim()) return;
    setPending({
      summary: `Request that ${ATTRIBUTE[attribute]} for "${productName}", ${scope(componentId, regionId)}, becomes "${words(values)}" (currently: ${words(current?.value ?? null)}). An owner, admin or manager other than you and the link approver must approve it before the Passport changes.`,
      body: { action: "request", entityId: view!.entityId, decisionId, productId, profileId: profile.id, target: { componentId, regionId }, attribute, value: values, rationale },
      key: crypto.randomUUID(),
    });
  }
  function decide(promotion: Promotion, action: "approve" | "reject" | "reverse") {
    if (!rationale.trim()) return;
    const verb = action === "approve" ? `Approve and write "${words(promotion.proposed_value)}" to the Passport` : action === "reject" ? "Reject this request" : "Reverse this promotion with a correcting Passport review";
    setPending({ summary: `${verb}. ${ATTRIBUTE[promotion.attribute_key]}, ${scope(promotion.target_component_id, promotion.target_region_id)}. It changes no stock, sales, accounting or product code.`, body: { action, entityId: view!.entityId, promotionId: promotion.id, expectedEventId: promotion.events.at(-1)?.id, rationale }, key: crypto.randomUUID() });
  }

  return (
    <div className="mid-promotion">
      <h4>Product Passport attribute</h4>
      {requestable ? <p className="gpc-note">Choose an existing Passport value that this reviewed motif supports. The motif link is evidence, not the value: a person chooses the value, and a second reviewer must accept it.</p> : null}
      {message ? <p className="gpc-note" role="status">{message}</p> : null}
      {!view.profiles.length ? <p className="gpc-note">This product has no Passport profile in this branch yet.</p> : null}
      {!requestable ? <p className="gpc-note">New requests need a currently effective, approved motif link for this product. Earlier promotions stay below for review and correction.</p> : null}
      {canRequest && view.profiles.length ? (
        <div className="mid-promotion-form">
          <label>Passport profile
            <select value={profileId} onChange={event => { setProfileId(event.target.value); setPart(""); }}>
              {view.profiles.length > 1 ? <option value="">Choose the design, variant, lot or piece</option> : null}
              {view.profiles.map(item => <option key={item.id} value={item.id}>{profileLabel(item)}</option>)}
            </select>
          </label>
          {profile ? (
            <label>Garment part and region
              <select value={part} onChange={event => setPart(event.target.value)}>
                <option value="">Choose where the motif is</option>
                {profile.components.flatMap(component => [
                  <option key={`${component.component_id}-all`} value={JSON.stringify([component.component_id, null])}>{scope(component.component_id, null)}</option>,
                  ...component.regions.map(region => <option key={region.region_id} value={JSON.stringify([component.component_id, region.region_id])}>{scope(component.component_id, region.region_id)}</option>),
                ])}
              </select>
            </label>
          ) : null}
          <label>Attribute
            <select value={attribute} onChange={event => { setAttribute(event.target.value); setValues([]); }}>
              {view.attributes.map(item => <option key={item.key} value={item.key}>{ATTRIBUTE[item.key]}</option>)}
            </select>
          </label>
          <fieldset>
            <legend>Value</legend>
            {options.map(option => (
              <label key={option}><input type="checkbox" checked={values.includes(option)} onChange={event => setValues(event.target.checked ? [...values, option] : values.filter(item => item !== option))} />{option.replace(/_/g, " ")}</label>
            ))}
          </fieldset>
          {componentId ? <dl className="mid-promotion-compare"><dt>Current accepted value</dt><dd>{words(current?.value ?? null)}</dd><dt>Proposed value</dt><dd>{values.length ? words(values) : "Choose at least one"}</dd></dl> : null}
        </div>
      ) : requestable && view.profiles.length && !view.viewer.canRequest ? <p className="gpc-note">Your role cannot request Passport changes in this branch.</p> : null}
      <label>Reason (required for every request and review) <input value={rationale} maxLength={280} onChange={event => setRationale(event.target.value)} /></label>
      {canRequest && view.profiles.length ? <div className="gpc-actions"><button type="button" disabled={!profile || !componentId || !values.length || !rationale.trim()} onClick={ask}>Request promotion</button></div> : null}

      {promotions.length ? <ul>
        {promotions.map(item => {
          const mine = item.requested_by === view.viewer.userId;
          return (
            <li key={item.id}>
              <p><strong>{ATTRIBUTE[item.attribute_key]}</strong> · {scope(item.target_component_id, item.target_region_id)}</p>
              <dl className="mid-promotion-compare"><dt>Accepted before</dt><dd>{words(item.prior_value)}</dd><dt>Proposed</dt><dd>{words(item.proposed_value)}</dd></dl>
              <p className="gpc-note">{STATUS[item.derived.status]}{item.derived.reason && item.derived.status !== "rejected" ? ` (${item.derived.reason.replace(/_/g, " ")})` : ""}.</p>
              <ol className="mid-promotion-history">
                {item.events.map(event => <li key={event.id} className="gpc-note">{EVENT[event.state]} by {event.actor_id === view.viewer.userId ? "you" : event.actor_role} on {new Date(event.created_at).toLocaleString()}{event.reason ? `: ${event.reason}` : ""}</li>)}
              </ol>
              <div className="gpc-actions">
                {view.viewer.canReview && item.derived.status === "requested" && !mine ? <>
                  <button type="button" disabled={!rationale.trim()} onClick={() => decide(item, "approve")}>Approve</button>
                  <button type="button" disabled={!rationale.trim()} onClick={() => decide(item, "reject")}>Reject</button>
                </> : null}
                {view.viewer.canReview && item.derived.status === "stale" && item.events.at(-1)?.state === "requested" ? <button type="button" disabled={!rationale.trim()} onClick={() => decide(item, "approve")}>Record as stale</button> : null}
                {view.viewer.canReview && (item.derived.status === "applied" || item.derived.status === "needs_review") ? <button type="button" disabled={!rationale.trim()} onClick={() => decide(item, "reverse")}>Reverse</button> : null}
              </div>
              {item.derived.status === "requested" && mine ? <p className="gpc-note">You requested this, so someone else must review it.</p> : null}
              {item.derived.status === "superseded" || item.derived.status === "needs_review" ? <p className="gpc-note"><a href={`/products/${item.product_id}/passport`}>Open the Product Passport</a> to see or correct the current value.</p> : null}
            </li>
          );
        })}
      </ul> : <p className="gpc-note">No promotion requests for this product.</p>}

      {pending ? (
        <section role="dialog" aria-modal="false" aria-labelledby={`promotion-confirm-${productId}`} className="mid-confirm">
          <h2 id={`promotion-confirm-${productId}`}>Confirm</h2>
          <p>{pending.summary}</p>
          <div className="gpc-actions">
            <button ref={confirmRef} type="button" className="gpc-primary" disabled={saving} onClick={() => void commit()}>{saving ? "Saving" : "Confirm"}</button>
            <button type="button" disabled={saving} onClick={() => setPending(null)}>Cancel</button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
