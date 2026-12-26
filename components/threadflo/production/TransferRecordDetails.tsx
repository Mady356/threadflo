"use client";

import type { Transfer, TransferLine } from "@/lib/production/transfers";
import { DirectoryRecord } from "../ui";
import { RecordLabel, RecordLine, RecordStatus, RecordSummary } from "./RecordParts";

const day = (value: string) => new Date(value.length > 10 ? value : `${value}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const amount = (n: number, unit: string) => `${n.toLocaleString("en-IN")} ${unit === "pcs" && n === 1 ? "pc" : unit}`;

export function TransferRecordDetails({ document, route, to, sent, received, outstanding, writtenOff, barcodes, missing, canAct, reportLabel, onWriteOff, onReport, onHistory }: {
  document: Transfer;
  route: string;
  to: string;
  sent: string;
  received: string;
  outstanding: string;
  writtenOff: string;
  barcodes: Map<string, string>;
  missing: { line: TransferLine; barcode?: string; quantity: number }[];
  canAct: boolean;
  reportLabel?: string;
  onWriteOff: (line: string) => void;
  onReport: () => void;
  onHistory: () => void;
}) {
  const items = new Map<string, { name: string; code: string; quantity: number; unit: string }>();
  for (const line of document.lines) {
    const key = JSON.stringify([line.productId, line.name, line.code, line.unit]);
    const row = items.get(key);
    if (row) row.quantity += line.quantity;
    else items.set(key, { name: line.name, code: line.code, quantity: line.quantity, unit: line.unit });
  }
  const closed = document.status === "arrived", losses = document.writeOffs || [], reports = document.discrepancies || [];
  const some = document.lines.some((line) => line.received > 0);
  const lastReason = reports.at(-1)?.reason.split("\n")[0].toLowerCase();
  const nameOf = (id: string) => barcodes.get(id) || document.lines.find((line) => line.id === id)?.name || "Item";
  const unitOf = (id: string) => document.lines.find((line) => line.id === id)?.unit || "pcs";
  const status = closed ? losses.length ? `${some ? `${received} received · ` : ""}${writtenOff} written off` : `Received at ${to}`
    : missing.length ? `${outstanding} missing${lastReason ? ` · ${lastReason}` : ""}`
      : some ? `${outstanding} still to receive` : `On the way · ${outstanding} to receive`;
  return <>
    <RecordSummary name={route} detail={`${document.reference} · ${closed ? "" : "sent "}${day(document.date)}`}
      left={closed && !losses.length ? `${sent} moved` : `${sent} sent`} right={closed ? losses.length ? "Closed" : "Completed" : some ? `${received} received` : "0 received"} />
    <RecordStatus attention={!closed}>{status}</RecordStatus>
    <RecordLabel>Items</RecordLabel>
    {[...items.entries()].map(([key, row]) => <RecordLine key={key} name={row.name} detail={row.code} value={amount(row.quantity, row.unit)} />)}
    {missing.map(({ line, barcode, quantity }) => <RecordLine key={line.id} name={line.unit === "pcs" ? "Missing piece" : "Missing"} detail={[barcode, line.name].filter(Boolean).join(" · ")} value={amount(quantity, line.unit)} />)}
    {losses.flatMap((entry) => entry.lines.map((row) => <RecordLine key={entry.id + row.id} name="Written off" detail={`${nameOf(row.id)} · ${entry.reason.toLowerCase()}`} value={amount(row.quantity, unitOf(row.id))} />))}
    {losses.map((entry) => <RecordLine key={entry.id} name={entry.actorName ? `Recorded by ${entry.actorName}` : "Recorded"} detail={[day(entry.at), entry.note].filter(Boolean).join(" · ")} />)}
    {!closed && (missing.length || reportLabel) ? <>
      <RecordLabel>Actions</RecordLabel>
      {missing.map(({ line, barcode }) => <DirectoryRecord key={line.id} name="Write off missing piece" disabled={!canAct} onClick={() => onWriteOff(line.id)}
        detail={missing.length > 1 ? barcode || line.name : "If it will not be found"} />)}
      {reportLabel ? <DirectoryRecord name="Report missing piece" detail={reportLabel} disabled={!canAct} onClick={onReport} /> : null}
    </> : null}
    <RecordLabel>Related activity</RecordLabel>
    <DirectoryRecord name="Stock movement" detail="See what changed at each place" onClick={onHistory} />
    {reports.map((entry, index) => <details className="production-material-details" key={entry.id}>
      <summary><span className="tf-directory-identity"><strong>Missing report{reports.length > 1 ? ` ${index + 1}` : ""}</strong><small>{day(entry.at)} · {entry.reason.split("\n")[0]}</small></span></summary>
      {entry.lines.filter((row) => row.quantity > 0).map((row) => <RecordLine key={row.id} name={nameOf(row.id)} detail="Reported missing" value={amount(row.quantity, unitOf(row.id))} />)}
      {entry.reason.includes("\n") ? <p className="production-caption">{entry.reason.split("\n").slice(1).join(" ")}</p> : null}
      {entry.attachmentIds?.map((id, photo) => <DirectoryRecord key={id} newTab name={`Photo ${photo + 1}`} detail="Open"
        href={`/api/production/transfers/media?${new URLSearchParams({ entity: document.entity, transfer: document.id, id })}`} />)}
    </details>)}
  </>;
}
