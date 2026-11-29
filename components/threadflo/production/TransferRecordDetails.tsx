"use client";
import type { Transfer } from "@/lib/production/transfers";

type Props = {
  document: Transfer;
  from: string;
  to: string;
  status: string;
  received: string;
  outstanding: string;
  barcodes: Map<string, string>;
  reportLabel?: string;
  canReport: boolean;
  onReport: () => void;
  onHistory: () => void;
};

export function TransferRecordDetails({
  document,
  from,
  to,
  status,
  received,
  outstanding,
  barcodes,
  reportLabel,
  canReport,
  onReport,
  onHistory,
}: Props) {
  const groups = new Map<
    string,
    { name: string; code: string; quantity: number; unit: string }
  >();
  for (const line of document.lines) {
    const key = JSON.stringify([
      line.productId,
      line.name,
      line.code,
      line.unit,
    ]);
    const group = groups.get(key);
    if (group) group.quantity += line.quantity;
    else
      groups.set(key, {
        name: line.name,
        code: line.code,
        quantity: line.quantity,
        unit: line.unit,
      });
  }
  const reports = document.discrepancies ?? [];
  const inTransit = document.status === "in_transit";
  const reportEntries = reports.map((entry) => (
    <section className="transfer-report-entry" key={entry.id}>
      <h2>Discrepancy</h2>
      {entry.lines
        .filter((row) => row.quantity > 0)
        .map((row) => {
          const line = document.lines.find((line) => line.id === row.id);
          const code = barcodes.get(row.id);
          return (
            <div key={row.id}>
              <span>{code ? "Piece" : "Item"}</span>
              <span>
                {code || line?.name || row.id}
                {!code && line ? " · " + row.quantity + " " + line.unit : ""}
              </span>
            </div>
          );
        })}
      <div>
        <span>Reason</span>
        <span className="transfer-report-reason">{entry.reason}</span>
      </div>
      {entry.attachmentIds?.map((id, index) => (
        <a
          key={id}
          target="_blank"
          rel="noreferrer"
          href={
            "/api/production/transfers/media?" +
            new URLSearchParams({
              entity: document.entity,
              transfer: document.id,
              id,
            })
          }
        >
          Open original discrepancy photo {index + 1}
        </a>
      ))}
      <details>
        <summary>Report details</summary>
        <small>
          Recorded {entry.at.slice(0, 10)} by {entry.actor}
        </small>
      </details>
    </section>
  ));
  return (
    <section className="transfer-saved-record transfer-document">
      <p className="transfer-operational-status">{status}</p>
      <div>
        <span>From</span>
        <span>{from}</span>
      </div>
      <div>
        <span>To</span>
        <span>{to}</span>
      </div>
      <h2>Items</h2>
      {[...groups.entries()].map(([key, group]) => (
        <div key={key}>
          <span>
            {group.name}
            <small>
              {[
                group.code,
                group.quantity.toLocaleString("en-IN") +
                  " " +
                  (group.unit === "pcs" && group.quantity === 1
                    ? "pc"
                    : group.unit),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </span>
        </div>
      ))}
      <div>
        <span>Received</span>
        <span>{received}</span>
      </div>
      <div>
        <span>Outstanding</span>
        <span>{outstanding}</span>
      </div>
      <button type="button" onClick={onHistory}>
        <span>
          Stock movement history<small>View linked record</small>
        </span>
        <img
          src="/approved/icons/people-chevron.svg"
          width={16}
          height={16}
          alt=""
        />
      </button>
      {reportLabel && (
        <button type="button" disabled={!canReport} onClick={onReport}>
          <span>
            Report discrepancy<small>{reportLabel}</small>
          </span>
          <img
            src="/approved/icons/people-chevron.svg"
            width={16}
            height={16}
            alt=""
          />
        </button>
      )}
      {reports.length > 0 &&
        (inTransit ? (
          reportEntries
        ) : (
          <details className="transfer-past-reports">
            <summary>Discrepancy history</summary>
            {reportEntries}
          </details>
        ))}
      {!inTransit && reports.length > 0 && (
        <p className="production-caption">
          All transferred items were received at {to}.
        </p>
      )}
      {inTransit &&
        (reports.length > 0 ||
          !document.lines.some((line) => line.received > 0)) && (
          <p className="production-caption">
            {reports.length
              ? "Unreceived goods remain unavailable until reconciled."
              : document.lines.every((line) => line.unit === "pcs")
                ? "Pieces are unavailable at both locations while in transit."
                : "Material stays unavailable at both locations until arrival is confirmed."}
          </p>
        )}
    </section>
  );
}
