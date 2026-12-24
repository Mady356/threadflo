"use client";
import { useRef, useState } from "react";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { captureJSON } from "@/lib/smart-capture/client";
import { Button, EditableField, TaskHeader } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import type { Place } from "../PlaceSelect";

/** Staged default location selection. Existing per-item allocations are untouched. */
export function PurchaseReceivingLocation({ doc, locations, update, onCreated, onClose }: {
  doc: VoucherDocument; locations: Place[]; update: (fn: (doc: VoucherDocument) => void) => void;
  onCreated: (place: Place) => void; onClose: () => void;
}) {
  let retained: { id: string; entity: string; name: string } | null = null;
  try { retained = JSON.parse(String(doc.h.purchase_location_create_request || "null")); } catch { /* Never silently replace a retained operation. */ }
  const [selected, setSelected] = useState(String(doc.h.godown || "")),
    [name, setName] = useState(retained?.name || String(doc.h.purchase_location_form_draft || "")),
    [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false), places = locations.filter(place => !place.company_entity_id || place.company_entity_id === doc.h.company_entity_id),
    chosen = places.find(place => place.id === selected);
  function apply(place: Place) {
    update(value => { value.h.godown = place.id; delete value.h.purchase_location_create_request; delete value.h.purchase_location_form_draft; });
    onClose();
  }
  async function saveSelection() {
    if (lock.current) return;
    if (!name.trim() && !doc.h.purchase_location_create_request) { if (chosen) apply(chosen); return; }
    lock.current = true; setBusy(true); setError("");
    try {
      if (doc.h.purchase_location_create_request && (!retained || !retained.id || !retained.entity || !retained.name)) throw Error("The original location request could not be read. Keep this draft and recover that request before creating another.");
      const request = retained || { id: crypto.randomUUID(), entity: String(doc.h.company_entity_id || ""), name: name.trim() };
      update(value => { value.h.purchase_location_create_request = JSON.stringify(request); });
      const place = await captureJSON("/api/workspace/locations", request) as Place;
      if (place.id !== request.id || place.company_entity_id !== request.entity) throw Error("The location response did not match this request. Retry the original request.");
      onCreated(place); apply(place);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Location save not confirmed. Retry the original request."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <ProductionFlow label="Receiving location" onClose={onClose} locked={busy}>
    <TaskHeader title="Receiving location" context="For this purchase entry" onBack={onClose} backDisabled={busy} />
    <div className="purchase-return-content purchase-return-focused" data-figma-node="2877:32484">
      <div role="radiogroup" aria-label="Receiving locations">{places.map(place => <label className="purchase-location-choice" key={place.id}><input type="radio" name="purchase-receiving-location" aria-label={place.name} disabled={busy || Boolean(doc.h.purchase_location_create_request)} checked={selected === place.id} onChange={() => { setSelected(place.id); setName(""); }} /><span>{place.name}{place.id === doc.h.godown ? <small>Default for this purchase</small> : null}</span></label>)}</div>
      <EditableField label="Add a location"><input aria-label="Location name" placeholder="Location name" value={name} maxLength={120} disabled={busy || Boolean(doc.h.purchase_location_create_request)} onChange={event => { setName(event.target.value); update(value => { value.h.purchase_location_form_draft = event.target.value; }); }} /></EditableField>
      {error ? <p role="alert">{error}</p> : null}
    </div>
    <PrimaryActionBar flow><Button variant="primary" disabled={busy || (!chosen && !name.trim())} onClick={() => void saveSelection()}>{doc.h.purchase_location_create_request ? "Retry original location" : name.trim() ? "Add location & use" : `Use ${chosen?.name || "location"}`}</Button></PrimaryActionBar>
  </ProductionFlow>;
}
