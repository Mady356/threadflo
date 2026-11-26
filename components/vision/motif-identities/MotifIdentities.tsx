"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sourcePhotoUrl } from "@/lib/vision/guided-flow";
import { identityView, resolveIdentity, type AssociationState, type IdentityCatalogue } from "@/lib/vision/motif-identities";
import type { RegionGeometry } from "@/lib/vision/region-geometry";
import "./motif-identities.css";
import { MotifReviewProvenance } from "./MotifReviewProvenance";

type Suggestion = { identityId: string; workingName: string; cosine: number };
type Pending = { summary: string; body: Record<string, unknown>; key: string };

const EMPTY: IdentityCatalogue = { identities: [], associations: [], references: [], aliases: [], relations: [], events: [] };
const STATES: [AssociationState, string][] = [["proposed", "Propose association"], ["uncertain", "Mark uncertain"], ["accepted", "Accept association"], ["rejected", "Reject: not this motif"]];
const EVENT_LABEL: Record<string, string> = {
  identity_proposed: "Identity proposed", identity_confirmed: "Identity confirmed", association_proposed: "Association proposed", association_uncertain: "Marked uncertain",
  association_accepted: "Association accepted", association_rejected: "Association rejected", association_removed: "Association removed", identity_renamed: "Renamed",
  alias_added: "Alias added", relation_recorded: "Relationship recorded", identity_merged: "Merged", merge_reversed: "Merge reversed", identity_split: "Split",
  split_reversed: "Split reversed", identity_archived: "Archived", evidence_revoked: "Evidence revoked by its owner",
};

// shortcut: duplicates the Phase 3B overlay instead of exporting it from MotifReview, which another agent owns; share it once PR #25 lands.
export function Crop({ assetId, geometry, label }: { assetId: string; geometry: RegionGeometry; label: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <figure><p className="gpc-note">The source photograph is unavailable.</p><figcaption>{label}</figcaption></figure>;
  return (
    <figure>
      <div style={{ position: "relative" }}>
        <img src={sourcePhotoUrl(assetId)} alt={label} style={{ width: "100%" }} onError={() => setMissing(true)} />
        {geometry?.kind === "rectangle" ? <div aria-hidden style={{ position: "absolute", left: `${geometry.x * 100}%`, top: `${geometry.y * 100}%`, width: `${geometry.width * 100}%`, height: `${geometry.height * 100}%`, border: "2px solid #9c3b4a" }} /> : null}
        {geometry?.kind === "polygon" ? <svg aria-hidden viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}><polygon points={geometry.points.map(point => `${point.x},${point.y}`).join(" ")} fill="none" stroke="#9c3b4a" strokeWidth="0.01" /></svg> : null}
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function MotifIdentities({ entityId = "", preview = null }: { entityId?: string; preview?: IdentityCatalogue | null }) {
  const [catalogue, setCatalogue] = useState<IdentityCatalogue>(preview || EMPTY);
  const [loading, setLoading] = useState(!preview && Boolean(entityId));
  const [message, setMessage] = useState(preview ? "Synthetic preview. Nothing here is a business photograph and nothing is saved." : entityId ? "" : "Open a branch before reviewing motif identities.");
  const [referenceId, setReferenceId] = useState("");
  const [identityId, setIdentityId] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [name, setName] = useState("");
  const [rationale, setRationale] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [splitIds, setSplitIds] = useState<string[]>([]);
  const [splitName, setSplitName] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  // Moving focus to the confirmation keeps it in view inside the app shell scroller and announces it to keyboard users.
  useEffect(() => { if (pending) confirmRef.current?.focus(); }, [pending]);

  const load = useCallback(async () => {
    if (preview || !entityId) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/vision/motif-identities?entity=${encodeURIComponent(entityId)}`);
      const payload = await response.json();
      if (!response.ok) { setMessage(payload.error || "Motif identities could not be read."); return; }
      setCatalogue(payload);
    } catch {
      setMessage("Motif identities could not be read. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [entityId, preview]);

  useEffect(() => { void load(); }, [load]);

  const reference = catalogue.references.find(item => item.id === referenceId);
  const view = useMemo(() => identityId ? identityView(catalogue, identityId) : null, [catalogue, identityId]);
  const active = catalogue.identities.filter(identity => identity.status === "proposed" || identity.status === "confirmed");
  const pair = reference && view ? catalogue.associations.find(item => !item.superseded_at && item.identity_id === view.identity.id && item.reference_id === reference.id) : undefined;

  async function suggest() {
    if (!reference || preview) { setSuggestions([]); return; }
    setSuggestions(null);
    const response = await fetch(`/api/vision/motif-identities?entity=${encodeURIComponent(entityId)}&suggestFor=${encodeURIComponent(reference.id)}`);
    const payload = await response.json();
    if (!response.ok) { setMessage(payload.error || "Suggestions could not be read."); setSuggestions([]); return; }
    setSuggestions(payload.suggestions || []);
    if (!payload.suggestions?.length) setMessage(payload.reason || "No accepted identity is near this crop.");
  }

  function ask(summary: string, body: Record<string, unknown>) {
    setPending({ summary, body: { ...body, entityId, rationale: rationale || undefined }, key: crypto.randomUUID() });
  }

  async function commit() {
    if (!pending) return;
    if (preview) { setMessage("Synthetic preview. The decision was not saved."); setPending(null); return; }
    setSaving(true);
    try {
      // The key stays with this confirmation, so a retry after a failed save cannot record the decision twice.
      const response = await fetch("/api/vision/motif-identities", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...pending.body, idempotencyKey: pending.key }) });
      const payload = await response.json();
      if (response.status === 409) { setMessage(payload.error); setPending(null); await load(); return; }
      if (!response.ok) { setMessage(payload.error || "The decision was not saved. Try again."); return; }
      setPending(null);
      setRationale("");
      setSplitIds([]);
      setMessage("Saved. The change is recorded in this identity's history.");
      if (payload.saved?.identity?.id && pending.body.action === "propose") setIdentityId(payload.saved.identity.id);
      await load();
    } catch {
      setMessage("The decision was not saved. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="gpc mid">
      <header className="gpc-top"><p className="gpc-kicker">Motif identities</p><h1>Link reviewed crops to a motif drawing</h1></header>
      <p className="gpc-note">An identity names one recurring drawing. It is not a SKU, colourway, supplier article, or complete saree design. A similarity score is an uncalibrated ranking and never decides a match. Real-saree retrieval quality is NOT_EVALUATED.</p>
      {message ? <p className="gpc-note" role="status">{message}</p> : null}
      {loading ? <p className="gpc-note" role="status">Loading identities.</p> : null}

      <section aria-labelledby="motif-crops">
        <h2 id="motif-crops">1. Choose a reviewed crop</h2>
        {!loading && !catalogue.references.length ? <p className="gpc-note">No shared motif crop has been saved in this branch.</p> : null}
        <div className="gpc-actions">
          {catalogue.references.map(item => <button key={item.id} type="button" aria-pressed={item.id === referenceId} className={item.id === referenceId ? "gpc-primary" : ""} onClick={() => { setReferenceId(item.id); setSuggestions(null); }}>{item.description || `Crop ${item.id.slice(0, 6)}`}{item.eligible ? "" : " (not eligible)"}</button>)}
        </div>
        {reference ? (
          <>
            <Crop assetId={reference.asset_id} geometry={reference.geometry} label={reference.removed ? "Revoked crop. It can no longer support an identity." : "Selected crop"} />
            {!reference.eligible ? <p className="gpc-note">This crop is not reviewed as usable and included, or reviewers disagree. It can be rejected, but not proposed or accepted.</p> : null}
            <div className="gpc-actions">
              <button type="button" onClick={() => void suggest()}>Show similar identities</button>
              <button type="button" onClick={() => { setReferenceId(""); setMessage("Left unassigned. Nothing was recorded."); }}>Leave unassigned</button>
            </div>
            {suggestions ? <ul aria-label="Suggested identities">{suggestions.map(item => <li key={item.identityId}><button type="button" onClick={() => setIdentityId(item.identityId)}>{item.workingName}</button> ranking {item.cosine.toFixed(3)}, context only</li>)}</ul> : null}
            <label>Working name for a new identity <input value={name} maxLength={80} onChange={event => setName(event.target.value)} /></label>
            <button type="button" disabled={!reference.eligible || !name.trim()} onClick={() => ask(`Propose a new identity "${name.trim()}" from this crop.`, { action: "propose", referenceId: reference.id, name: name.trim() })}>Create identity</button>
          </>
        ) : null}
      </section>

      <section aria-labelledby="motif-identity-list">
        <h2 id="motif-identity-list">2. Identities</h2>
        {!loading && !catalogue.identities.length ? <p className="gpc-note">No identity yet. A crop can stay reviewed and searchable without one.</p> : null}
        <div className="gpc-actions">
          {catalogue.identities.map(identity => <button key={identity.id} type="button" aria-pressed={identity.id === identityId} className={identity.id === identityId ? "gpc-primary" : ""} onClick={() => setIdentityId(identity.id)}>{identity.working_name} ({identity.status})</button>)}
        </div>
      </section>

      {view ? (
        <section aria-labelledby="motif-identity-detail">
          <h2 id="motif-identity-detail">{view.identity.working_name}</h2>
          {view.historical ? <p className="gpc-note">You opened {view.requested.slice(0, 8)}, which was merged. Showing the surviving identity.</p> : null}
          <p className="gpc-note">Status {view.identity.status}. {view.acceptedCount} accepted crop{view.acceptedCount === 1 ? "" : "s"}. Revision {view.identity.revision}. ID {view.identity.id}.{view.aliases.length ? ` Also called ${view.aliases.join(", ")}.` : ""}</p>
          {view.needsReview.length ? <p className="gpc-note">{view.needsReview.length} linked crop{view.needsReview.length === 1 ? " is" : "s are"} no longer eligible evidence. Review and remove them.</p> : null}
          <div className="gpc-region-list">{view.representative.map(item => <Crop key={item.id} assetId={item.asset_id} geometry={item.geometry} label={item.description || "Accepted crop"} />)}</div>

          <label>Reason (required for removal, merge, split, and reversal) <input value={rationale} maxLength={280} onChange={event => setRationale(event.target.value)} /></label>

          {reference ? (
            <div className="gpc-actions" role="group" aria-label="Associate selected crop">
              {pair ? <span className="gpc-note">Current: {pair.state}</span> : null}
              {STATES.map(([state, label]) => <button key={state} type="button" disabled={pair?.state === state || (state !== "rejected" && !reference.eligible) || (state === "accepted" && view.identity.status !== "confirmed")} onClick={() => ask(`${label} for the selected crop and "${view.identity.working_name}".`, { action: "associate", identityId: view.identity.id, referenceId: reference.id, state, expectedAssociationId: pair?.id })}>{label}</button>)}
            </div>
          ) : <p className="gpc-note">Choose a crop above to associate it.</p>}

          <div className="gpc-actions" role="group" aria-label="Identity changes">
            {view.identity.status === "proposed" ? <button type="button" onClick={() => ask(`Confirm "${view.identity.working_name}" as an analytical identity.`, { action: "confirm", identityId: view.identity.id, expectedRevision: view.identity.revision })}>Confirm identity</button> : null}
            <button type="button" disabled={!name.trim()} onClick={() => ask(`Rename "${view.identity.working_name}" to "${name.trim()}". The identity ID does not change.`, { action: "rename", identityId: view.identity.id, expectedRevision: view.identity.revision, name: name.trim() })}>Rename to the working name above</button>
          </div>

          <h3>Accepted and pending crops</h3>
          <ul>
            {[...view.directAccepted, ...view.pending.filter(item => item.identity_id === view.identity.id)].map(item => (
              <li key={item.id}>
                <label><input type="checkbox" aria-label={`Move ${item.description || "this crop"} in a split`} disabled={item.state !== "accepted"} checked={splitIds.includes(item.id)} onChange={event => setSplitIds(current => event.target.checked ? [...current, item.id] : current.filter(value => value !== item.id))} /> {item.description || `Crop ${item.reference_id.slice(0, 6)}`}, {item.state}{item.evidence_eligible ? "" : ", evidence no longer eligible"}</label>
                {" "}<button type="button" onClick={() => ask(`Remove this crop from "${view.identity.working_name}". History keeps the earlier decision.`, { action: "associate", identityId: view.identity.id, referenceId: item.reference_id, state: "removed", expectedAssociationId: item.id })}>Remove association</button>
              </li>
            ))}
          </ul>

          <h3>Review merge</h3>
          <div className="gpc-actions">
            <select aria-label="Surviving identity" value={mergeTarget} onChange={event => setMergeTarget(event.target.value)}>
              <option value="">Choose the surviving identity</option>
              {active.filter(identity => identity.id !== view.identity.id && identity.status === "confirmed").map(identity => <option key={identity.id} value={identity.id}>{identity.working_name}</option>)}
            </select>
            <button type="button" disabled={!mergeTarget || view.identity.status === "merged"} onClick={() => { const target = catalogue.identities.find(identity => identity.id === mergeTarget); if (target) ask(`Merge "${view.identity.working_name}" into "${target.working_name}". Both IDs are kept and the merge can be reversed.`, { action: "merge", identityId: view.identity.id, expectedRevision: view.identity.revision, targetIdentityId: target.id, targetExpectedRevision: target.revision }); }}>Review merge</button>
          </div>

          <h3>Review split</h3>
          <div className="gpc-actions">
            <input aria-label="Name for the separated identity" placeholder="Name for the separated identity" value={splitName} maxLength={80} onChange={event => setSplitName(event.target.value)} />
            <button type="button" disabled={!splitIds.length || !splitName.trim() || view.identity.status !== "confirmed"} onClick={() => ask(`Move ${splitIds.length} checked crop${splitIds.length === 1 ? "" : "s"} into a new identity "${splitName.trim()}". Unchecked crops stay.`, { action: "split", identityId: view.identity.id, expectedRevision: view.identity.revision, associationIds: splitIds, name: splitName.trim() })}>Review split</button>
          </div>

          <h3>Merge and split history</h3>
          {view.structural.length ? (
            <ul>
              {view.structural.map(event => {
                const reversed = catalogue.events.some(other => other.reverses_event_id === event.id);
                const merged = event.kind === "identity_merged" ? resolveIdentity(catalogue.identities, event.identity_id) : null;
                return (
                  <li key={event.id}>
                    {EVENT_LABEL[event.kind]} {new Date(event.created_at).toLocaleString()}{event.rationale ? `. ${event.rationale}` : ""}{reversed ? ". Reversed." : ""}
                    {!reversed && event.kind === "identity_merged" && merged ? <> <button type="button" onClick={() => { const source = catalogue.identities.find(identity => identity.id === event.identity_id); if (source) ask(`Reverse the merge of "${source.working_name}".`, { action: "unmerge", identityId: source.id, expectedRevision: source.revision }); }}>Reverse merge</button></> : null}
                    {!reversed && event.kind === "identity_split" ? <> <button type="button" onClick={() => { const source = catalogue.identities.find(identity => identity.id === event.identity_id); if (source) ask(`Reverse this split and return its crops to "${source.working_name}".`, { action: "unsplit", identityId: source.id, expectedRevision: source.revision, splitEventId: event.id }); }}>Reverse split</button></> : null}
                  </li>
                );
              })}
            </ul>
          ) : <p className="gpc-note">No merge or split yet.</p>}

          <h3>Recent changes</h3>
          <ul>{view.recent.map(event => <li key={event.id}>{EVENT_LABEL[event.kind] || event.kind}, {event.actor_role}, {new Date(event.created_at).toLocaleString()}{event.rationale ? `. ${event.rationale}` : ""}</li>)}</ul>
        </section>
      ) : null}

      {reference && !preview ? <MotifReviewProvenance key={reference.id} entityId={entityId} referenceId={reference.id} /> : null}

      {pending ? (
        <section role="dialog" aria-modal="false" aria-labelledby="motif-confirm" className="mid-confirm">
          <h2 id="motif-confirm">Confirm decision</h2>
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
