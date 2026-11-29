"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { FullScreenTask } from "../FullScreenTask";
import { Button, RecordIdentity, SearchInput } from "../ui";

const Scanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog));

export type ReturnPiece = {
  id: string;
  barcode: string;
  sourceLine: string;
  locationId: string;
  colour: string;
  size: string;
  code: string;
};

type PiecePage = { pieces: ReturnPiece[]; total: number };
type Props = {
  purchase: string;
  supplier: string;
  reference: string;
  locations: { id: string; name: string }[];
  initial: ReturnPiece[];
  replacingQuantities: Set<string>;
  onClose: () => void;
  onUse: (pieces: ReturnPiece[]) => void;
};

export function PurchaseReturnPiecePicker({ purchase, supplier, reference, locations, initial, replacingQuantities, onClose, onUse }: Props) {
  const [marked, setMarked] = useState(initial);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<PiecePage>({ pieces: [], total: 0 });
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError("");
    const params = new URLSearchParams({ id: purchase, view: "pieces", code: query.trim(), offset: String(offset) });
    async function load() {
      try {
        const response = await fetch("/api/purchase-invoices/reversal?" + params, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw Error(result.error || "Could not load original pieces.");
        if (!controller.signal.aborted) setPage(result);
      } catch (reason) {
        if (!controller.signal.aborted) setError((reason as Error).message);
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [purchase, query, offset, attempt]);

  function search(value: string) {
    setPending(true);
    setOffset(0);
    setQuery(value);
    if (value === query && offset === 0) setAttempt(previous => previous + 1);
  }
  const count = marked.length;
  const label = count === 1 ? "1 piece" : `${count} pieces`;
  const multipleLocations = new Set(marked.map(piece => piece.locationId)).size > 1;
  const node = count === 0 ? "2878:29122" : count === 1 ? "2878:29163" : count >= 3 ? "2873:92519" : multipleLocations ? "2873:92803" : "2873:92290";
  const replaces = marked.some(piece => replacingQuantities.has(JSON.stringify([piece.sourceLine, piece.colour, piece.size, piece.locationId])));

  return (
    <FullScreenTask title="Select pieces" node={node} className="purchase-return-piece-task" onBack={onClose}
      footer={<>
        <span role="status">{count ? label + " selected" : "No pieces selected"}</span>
        {replaces && <small>The selected barcodes replace the entered quantity at their location.</small>}
        <Button variant="primary" disabled={!count || pending || Boolean(error)} onClick={() => onUse(marked)}>{count ? "Use " + label : "Select pieces"}</Button>
        <Button variant="navigation" onClick={onClose}>Cancel</Button>
      </>}>
      <div className="purchase-piece-source"><strong>{supplier}</strong><small>{reference}</small></div>
      <SearchInput value={query} onChange={search} placeholder="Search barcode or item code" maxLength={160}
        onScan={() => setScanning(true)} scanLabel="Scan return piece" />
      {pending ? <p role="status">Loading original pieces…</p> : error ? (
        <div role="alert">{error} <Button onClick={() => setAttempt(value => value + 1)}>Retry</Button></div>
      ) : <>
        <p>{page.total} {page.total === 1 ? "piece" : "pieces"} available</p>
        <div className="purchase-original-pieces">
          {page.pieces.map(piece => {
            const selected = marked.some(value => value.id === piece.id);
            return <button type="button" key={piece.id} aria-pressed={selected}
              onClick={() => setMarked(previous => previous.some(value => value.id === piece.id)
                ? previous.filter(value => value.id !== piece.id) : [...previous, piece])}>
              <span className="purchase-piece-marker" aria-hidden="true" />
              <RecordIdentity name={piece.barcode} detail={[piece.code, piece.colour, piece.size, locations.find(value => value.id === piece.locationId)?.name].filter(Boolean).join(" · ")} />
            </button>;
          })}
        </div>
        {offset > 0 && <Button onClick={() => setOffset(value => Math.max(0, value - 40))}>Previous pieces</Button>}
        {offset + page.pieces.length < page.total && <Button onClick={() => setOffset(value => value + page.pieces.length)}>More pieces</Button>}
      </>}
      {scanning && <Scanner open title="Scan return piece" manualPlaceholder="Type barcode or item code"
        onClose={() => setScanning(false)} onScanValue={async code => { search(code); setScanning(false); return true; }} />}
    </FullScreenTask>
  );
}
