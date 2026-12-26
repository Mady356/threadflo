"use client";

import { ApprovedIcon } from "../ApprovedIcon";
import { transferOutstanding, type TransferLine } from "@/lib/production/transfers";

export type ArrivalPiece = { line: TransferLine; barcode: string };

/** Each piece is ticked or scanned by its own barcode; anything left stays on the way. */
export function TransferPieceArrival({ receivedBefore, from, to, pieces, arrivals, verified, disabled, onScan, onTick }: {
  receivedBefore: number;
  from: string;
  to: string;
  pieces: ArrivalPiece[];
  arrivals: Record<string, string>;
  verified: string[];
  disabled: boolean;
  onScan: () => void;
  onTick: (id: string, ticked: boolean) => void;
}) {
  const arrived = (line: TransferLine) => verified.includes(line.id) && Number(arrivals[line.id]) === 1;
  const count = pieces.filter(({ line }) => arrived(line)).length;
  const pcs = (n: number) => `${n} ${n === 1 ? "pc" : "pcs"}`;
  return (
    <section className="transfer-saved-record transfer-arrival-pieces transfer-document">
      <p className="transfer-operational-status">
        {receivedBefore > 0 ? `${receivedBefore} received · ${pieces.length} still to arrive`
          : count > 0 && count < pieces.length ? `${count} of ${pieces.length} arrived` : `${pcs(pieces.length)} expected`}
      </p>
      <div><span>From</span><span>{from}</span></div>
      <div><span>To</span><span>{to}</span></div>
      <h2>{receivedBefore ? pieces.length === 1 ? "Piece still to arrive" : "Pieces still to arrive" : "Pieces that arrived"}</h2>
      {pieces.map(({ line, barcode }) => (
        <button key={line.id} type="button" className="transfer-arrival-piece" disabled={disabled} aria-pressed={arrived(line)}
          aria-label={`${barcode} · ${line.name}`} onClick={() => onTick(line.id, !arrived(line))}>
          <span className="transfer-arrival-marker" data-verified={arrived(line)} aria-hidden="true" />
          <span>{barcode}<small>{line.name}</small></span>
          <span>{pcs(transferOutstanding(line))}</span>
        </button>
      ))}
      <button className="transfer-arrival-scan" type="button" disabled={disabled} onClick={onScan} aria-label="Scan arrived piece">
        <ApprovedIcon name="search" />
        <span>Scan or search barcode</span>
        <span className="transfer-scan-icon"><ApprovedIcon name="scan" /></span>
      </button>
      {receivedBefore ? <>
        <div><span>Previously received</span><span>{pcs(receivedBefore)}</span></div>
        <div><span>Received now</span><span>{pcs(count)}</span></div>
      </> : <div><span>Arrived at {to}</span><span>{count} of {pieces.length} pcs</span></div>}
      <p className="production-caption">
        {receivedBefore && count === pieces.length ? "This completes the transfer."
          : count > 0 && count < pieces.length ? "Pieces not ticked stay on the way." : `Tick only the pieces that reached ${to}.`}
      </p>
    </section>
  );
}
