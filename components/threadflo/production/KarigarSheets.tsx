"use client";

import { shortRefs } from "@/lib/threadflo/short-reference";
import { useState } from "react";
import { Button, EditableField, Sheet, money } from "../ui";
import {
  LOSS_REASONS, materialRemaining, quotedCharges,
  type Job, type Material, type RateQuote,
} from "@/lib/production/workspace";
import { countText } from "@/lib/production/presentation";
import { RecordValue } from "./RecordParts";

export type QuoteInput = { rate: number; basis: RateQuote["basis"]; note?: string };
export const basisText = (basis: RateQuote["basis"]) => basis === "accepted" ? "for each piece" : "for the whole job";
export const quoteText = (quote: Pick<RateQuote, "rate" | "basis">) => `${money(quote.rate)} ${basisText(quote.basis)}`;
/** One wording for the rate wherever it is shown. */
export function rateSummary(job: Job) {
  if (job.quote) return `Asked for ${quoteText(job.quote)}`;
  if (job.rate.status === "agreed" && job.rate.rate !== null) return `Approved · ${quoteText({ rate: job.rate.rate, basis: job.rate.basis })}`;
  return "Not added yet";
}
const whole = (value: string) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) > 0;

/** 2940 · 75 and 84: what the karigar asked for. Nothing is payable until the owner approves it. */
export function KarigarRateSheet({ context, initial, received, before = false, busy = false, error, onSave, onClear, onClose }: {
  context: string;
  initial?: QuoteInput;
  /** Pieces already accepted, for the amount to pay. */
  received?: number;
  before?: boolean;
  busy?: boolean;
  error?: string;
  onSave: (quote: QuoteInput) => void;
  onClear?: () => void;
  onClose: () => void;
}) {
  const [rate, setRate] = useState(initial ? String(initial.rate) : ""),
    [basis, setBasis] = useState<QuoteInput["basis"]>(initial?.basis || "accepted"),
    [note, setNote] = useState(initial?.note || "");
  const valid = whole(rate) && Math.round(Number(rate) * 100) / 100 === Number(rate);
  return (
    <Sheet compact closeLabel="Close" className="production-record-sheet" title="Karigar’s rate" onClose={() => { if (!busy) onClose(); }}>
      <div className="production-sheet-body">
        <p>{context}</p>
        <div className="production-sheet-pair">
          <EditableField label="Rate · ₹">
            <input aria-label="Karigar’s rate in rupees" type="number" inputMode="decimal" min="0" step="0.01" value={rate} disabled={busy}
              onChange={event => setRate(event.target.value)} />
          </EditableField>
          <EditableField label="For">
            <select aria-label="Rate is for" value={basis} disabled={busy} onChange={event => setBasis(event.target.value as QuoteInput["basis"])}>
              <option value="accepted">Each piece</option>
              <option value="fixed">Whole job</option>
            </select>
          </EditableField>
        </div>
        <EditableField label="Note · optional">
          <input aria-label="Rate note" maxLength={500} value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
        </EditableField>
        {!before && received !== undefined && valid && (basis === "fixed" || received > 0)
          ? <RecordValue label="To pay" value={money(basis === "fixed" ? Number(rate) : Number(rate) * received)} /> : null}
        <p>{before ? "Leave this empty if he will tell you after the work. " : ""}The owner approves the rate before it is paid.</p>
        {error ? <p role="alert">{error}</p> : null}
        <Button variant="primary" loading={busy} disabled={busy || !valid}
          onClick={() => onSave({ rate: Number(rate), basis, ...(note.trim() ? { note: note.trim() } : {}) })}>Save rate</Button>
        {initial && onClear ? <Button disabled={busy} onClick={onClear}>Remove rate</Button> : null}
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

/** 2940 · 76: the owner decides whether the asked rate is right. */
export function ApproveRateSheet({ job, karigar, busy, error, onApprove, onChange, onClose }: {
  job: Job;
  karigar: string;
  busy: boolean;
  error?: string;
  onApprove: () => void;
  onChange: () => void;
  onClose: () => void;
}) {
  const quote = job.quote!;
  const accepted = job.outputs.filter(row => row.accepted > 0).map(row => ({ quantity: row.accepted, unit: row.unit }));
  const pay = quotedCharges(job) || 0;
  return (
    <Sheet compact closeLabel="Close" className="production-record-sheet" title="Approve rate" onClose={() => { if (!busy) onClose(); }}>
      <div className="production-sheet-body">
        <p>{[shortRefs(job.reference), quote.byName ? `added by ${quote.byName}` : "", new Date(quote.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })].filter(Boolean).join(" · ")}</p>
        <RecordValue label={`${karigar} asked for`} value={quoteText(quote)} />
        {accepted.length ? <RecordValue label="Pieces received" value={countText(accepted)} /> : null}
        {quote.note ? <RecordValue label="Note" value={quote.note} /> : null}
        {pay > 0 ? <RecordValue label="To pay" value={money(pay)} /> : <p>What to pay is worked out when the finished pieces are received.</p>}
        {error ? <p role="alert">{error}</p> : null}
        <Button variant="primary" loading={busy} disabled={busy} onClick={onApprove}>{pay > 0 ? `Approve ${money(pay)}` : "Approve rate"}</Button>
        <Button disabled={busy} onClick={onChange}>Change rate</Button>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

export type LossInput = { inputId: string; quantity: number; reason: string; note?: string };
/** 2940 · 77: anyone may record it; the reason and the person are kept. */
export function LostMaterialSheet({ context, materials, limit = materialRemaining, initial, recordsNow = true, busy = false, error, onSave, onRemove, onClose }: {
  context: string;
  materials: Material[];
  limit?: (material: Material) => number;
  initial?: LossInput;
  /** False inside Job Receive, where Confirm Job Receive records it. */
  recordsNow?: boolean;
  busy?: boolean;
  error?: string;
  onSave: (loss: LossInput) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const open = materials.filter(row => limit(row) > 0);
  const known = LOSS_REASONS as readonly string[];
  const [inputId, setInputId] = useState(initial?.inputId || open[0]?.id || ""),
    [quantity, setQuantity] = useState(String(initial?.quantity || 1)),
    [reason, setReason] = useState<string>(initial ? known.includes(initial.reason) ? initial.reason : "Other" : LOSS_REASONS[0]),
    [note, setNote] = useState(initial?.note || "");
  const material = open.find(row => row.id === inputId), max = material ? limit(material) : 0;
  const n = Number(quantity), pieces = material?.unit === "pcs" || material?.unit === "pc";
  const valid = Boolean(material) && whole(quantity) && n <= max && (!pieces || Number.isInteger(n)) && (reason !== "Other" || note.trim().length >= 3);
  const amount = `${quantity || 0} ${pieces ? n === 1 ? "pc" : "pcs" : material?.unit || ""}`;
  return (
    <Sheet compact closeLabel="Close" className="production-record-sheet" title="Lost or spoiled" onClose={() => { if (!busy) onClose(); }}>
      <div className="production-sheet-body">
        <p>{context}</p>
        <EditableField label="Material">
          <select aria-label="Lost or spoiled material" value={inputId} disabled={busy} onChange={event => setInputId(event.target.value)}>
            {open.map(row => <option key={row.id} value={row.id}>{row.name}{open.some(other => other.id !== row.id && other.name === row.name) ? ` · ${row.code}` : ""}</option>)}
          </select>
        </EditableField>
        <div className="production-sheet-pair">
          <EditableField label={`Quantity · ${material?.unit || "pcs"}`}>
            <input aria-label="Lost or spoiled quantity" type="number" inputMode="decimal" min="0" max={max} step={pieces ? 1 : 0.001} value={quantity} disabled={busy}
              onChange={event => setQuantity(event.target.value)} />
          </EditableField>
          <EditableField label="Reason">
            <select aria-label="Why it was lost or spoiled" value={reason} disabled={busy} onChange={event => setReason(event.target.value)}>
              {LOSS_REASONS.map(row => <option key={row}>{row}</option>)}
            </select>
          </EditableField>
        </div>
        <EditableField label={reason === "Other" ? "What happened" : "Note · optional"}>
          <input aria-label="Loss note" maxLength={500} value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
        </EditableField>
        {material && whole(quantity) && n > max ? <p role="alert">Only {max} {material.unit} {recordsNow ? "still with the karigar" : "left to account for"}.</p> : null}
        {!open.length ? <p>Nothing is still with the karigar.</p> : <p>It leaves stock and is recorded with your name.</p>}
        {error ? <p role="alert">{error}</p> : null}
        <Button variant="primary" loading={busy} disabled={busy || !valid}
          onClick={() => onSave({ inputId, quantity: n, reason, ...(note.trim() ? { note: note.trim() } : {}) })}>Record {amount.trim()}</Button>
        {initial && onRemove ? <Button disabled={busy} onClick={onRemove}>Remove</Button> : null}
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

/** 2940 · 79: closes a transfer line that will not arrive. */
export function WriteOffPieceSheet({ context, item, busy, error, onSave, onClose }: {
  context: string;
  item: { label: string; value: string; button: string };
  busy: boolean;
  error?: string;
  onSave: (value: { reason: string; note?: string }) => void;
  onClose: () => void;
}) {
  const reasons = ["Lost on the way", "Not sent", "Spoiled on the way", "Other"];
  const [reason, setReason] = useState(reasons[0]), [note, setNote] = useState("");
  return (
    <Sheet compact closeLabel="Close" className="production-record-sheet" title="Write off piece" onClose={() => { if (!busy) onClose(); }}>
      <div className="production-sheet-body">
        <p>{context}</p>
        <RecordValue label={item.label} value={item.value} />
        <EditableField label="Reason">
          <select aria-label="Why it is missing" value={reason} disabled={busy} onChange={event => setReason(event.target.value)}>
            {reasons.map(row => <option key={row}>{row}</option>)}
          </select>
        </EditableField>
        <EditableField label={reason === "Other" ? "What happened" : "Note · optional"}>
          <input aria-label="Write-off note" maxLength={500} value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
        </EditableField>
        <p>It leaves stock and is recorded with your name.</p>
        {error ? <p role="alert">{error}</p> : null}
        <Button variant="primary" loading={busy} disabled={busy || (reason === "Other" && note.trim().length < 3)}
          onClick={() => onSave({ reason, ...(note.trim() ? { note: note.trim() } : {}) })}>{item.button}</Button>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}
