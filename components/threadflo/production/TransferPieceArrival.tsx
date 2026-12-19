"use client";

import { ApprovedIcon } from "../ApprovedIcon";
import type { TransferLine } from "@/lib/production/transfers";

export type ArrivalPiece = { line: TransferLine; barcode: string };

export function TransferPieceArrival({
  receivedBefore,
  from,
  to,
  pieces,
  arrivals,
  verified,
  onScan,
  onQuantity,
  onReport,
}: {
  receivedBefore: number;
  from: string;
  to: string;
  pieces: ArrivalPiece[];
  arrivals: Record<string, string>;
  verified: string[];
  onScan: () => void;
  onQuantity: (id: string, quantity: string) => void;
  onReport: () => void;
}) {
  const count = pieces.filter(
    ({ line }) => verified.includes(line.id) && Number(arrivals[line.id]) === 1,
  ).length;
  return (
    <section className="transfer-saved-record transfer-arrival-pieces transfer-document">
      <p className="transfer-operational-status">
        {receivedBefore > 0
          ? "Partially received · " + pieces.length + " outstanding"
          : count > 0 && count < pieces.length
            ? "Partial arrival · " +
              count +
              " of " +
              pieces.length +
              " verified"
            : "In transit · " +
              pieces.length +
              (pieces.length === 1 ? " piece" : " pieces") +
              " expected"}
      </p>
      <div>
        <span>From</span>
        <span>{from}</span>
      </div>
      <div>
        <span>To</span>
        <span>{to}</span>
      </div>
      <h2>
        {receivedBefore
          ? pieces.length === 1
            ? "Original outstanding barcode"
            : "Original outstanding barcodes"
          : "Verify arrived pieces"}
      </h2>
      {pieces.map(({ line, barcode }) => {
        const checked =
          verified.includes(line.id) && Number(arrivals[line.id]) === 1;
        return (
          <div key={line.id} className="transfer-arrival-piece">
            <span
              className="transfer-arrival-marker"
              data-verified={checked}
              aria-label={checked ? "Verified" : "Awaiting verification"}
            />
            <span>
              {barcode}
              <small>{line.name}</small>
            </span>
            <span>{line.quantity - line.received} pc</span>
          </div>
        );
      })}
      <button
        className="transfer-arrival-scan"
        type="button"
        onClick={onScan}
        aria-label="Verify arrived barcode"
      >
        <ApprovedIcon name="search" />
        <span>Scan or search barcode</span>
        <span className="transfer-scan-icon">
          <ApprovedIcon name="scan" />
        </span>
      </button>
      {receivedBefore ? (
        <>
          <div>
            <span>Previously received</span>
            <span>
              {receivedBefore} {receivedBefore === 1 ? "pc" : "pcs"}
            </span>
          </div>
          <div>
            <span>Received now</span>
            <span>
              {count} {count === 1 ? "pc" : "pcs"}
            </span>
          </div>
        </>
      ) : (
        <div>
          <span>Verified at {to}</span>
          <span>
            {count} of {pieces.length} pcs
          </span>
        </div>
      )}
      <p className="production-caption">
        {receivedBefore
          ? "Confirming closes the transfer only after the remaining barcodes are verified."
          : count > 0 && count < pieces.length
            ? "Unverified pieces remain in transit."
            : "Confirm only the original verified barcodes. Destination is fixed by the dispatch record."}
      </p>
      <details>
        <summary>Receipt options</summary>
        {pieces.map(({ line, barcode }) => (
          <label className="production-transfer-field" key={line.id}>
            <span>Received now · {barcode}</span>
            <input
              aria-label={`Received now ${barcode}`}
              type="number"
              min="0"
              max="1"
              step="1"
              value={arrivals[line.id] || ""}
              onChange={(event) => onQuantity(line.id, event.target.value)}
            />
          </label>
        ))}
        <button
          type="button"
          className="production-transfer-quiet"
          onClick={onReport}
        >
          Report discrepancy ›
        </button>
      </details>
    </section>
  );
}
