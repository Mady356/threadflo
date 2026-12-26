"use client";

import { useEffect, useRef, useState } from "react";
import type { PrinterView } from "@/lib/bridge/types";
import { PrintLabelsButton } from "@/components/bridge/PrintLabelsButton";
import { Button, EditableField, Sheet } from "../ui";

export type LabelPiece = { id: string; barcode: string; name: string; code: string; product: string };

/** Labels for the pieces a job made. Printing uses their existing barcodes and creates no stock. */
export function PieceLabelsSheet({ job, title, pieces, onClose }: { job: string; title: string; pieces: LabelPiece[]; onClose: () => void }) {
  const [selected, setSelected] = useState(() => pieces.map(piece => piece.id));
  const [printers, setPrinters] = useState<PrinterView[]>([]), [printer, setPrinter] = useState("");
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const operation = useRef(crypto.randomUUID());
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch("/api/bridge/printers", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Printers unavailable.");
        const labels = (body.printers as PrinterView[]).filter(row => row.purpose === "labels");
        if (controller.signal.aborted) return;
        setPrinters(labels);
        setPrinter(labels[0]?.id || "");
      })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  const chosen = pieces.filter(piece => selected.includes(piece.id));
  return (
    <Sheet compact closeLabel="Close" className="production-record-sheet" title="Print labels" onClose={onClose}>
      <div className="production-sheet-body">
        <p>{title} · {chosen.length} of {pieces.length} pieces</p>
        <div className="production-label-list">
          {pieces.map(piece => <label className="production-label-choice" key={piece.id}>
            <input type="checkbox" checked={selected.includes(piece.id)} onChange={event => {
              operation.current = crypto.randomUUID();
              const on = event.target.checked;
              setSelected(old => on ? [...old, piece.id] : old.filter(id => id !== piece.id));
            }} />
            <span className="tf-directory-identity"><strong>{piece.name}</strong><small>{piece.barcode}</small></span>
          </label>)}
        </div>
        <EditableField label="Printer">
          <select aria-label="Printer" value={printer} disabled={loading || Boolean(error)} onChange={event => {
            operation.current = crypto.randomUUID();
            setPrinter(event.target.value);
          }}>
            {!printers.length ? <option value="">{loading ? "Loading printers…" : "No label printer connected"}</option> : null}
            {printers.map(row => <option key={row.id} value={row.id}>{row.name}{row.online ? "" : " · offline"}</option>)}
          </select>
        </EditableField>
        {error ? <p role="alert">{error} <Button onClick={() => setAttempt(value => value + 1)}>Retry</Button></p> : null}
        {!loading && !error && !printers.length ? <a href="/more/settings/bridge">Connect a label printer</a> : null}
        <PrintLabelsButton key={`${selected.join(":")}:${printer}`} label={`Print ${chosen.length} ${chosen.length === 1 ? "label" : "labels"}`}
          disabled={!chosen.length || !printer || loading}
          request={() => !chosen.length || !printer ? null : {
            idempotencyKey: `production-labels:${job}:${operation.current}`,
            title: `Job labels · ${title}`, templateKind: "product", printerId: printer,
            entityType: "production_job", entityId: job,
            labels: chosen.map(piece => ({ copies: 1, fields: {
              barcode: piece.barcode, sku: piece.code, item_name: piece.name, product_id: piece.product, inventory_unit_id: piece.id,
            } })),
          }} />
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}
