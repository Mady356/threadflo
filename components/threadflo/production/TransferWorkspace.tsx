"use client";
import { sameLabel } from "@/lib/scanner/identity";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { readStockIdentity } from "@/lib/inventory/stock-identity";
import type { Transfer, TransferLine } from "@/lib/production/transfers";
import type { TransferIntent } from "@/lib/production/transfer-intent";
import { validTransferIntent } from "@/lib/production/transfer-intent";
import type { ProductionData } from "./useProduction";
import { Button, RecordIdentity } from "../ui";
import { ApprovedIcon } from "../ApprovedIcon";
import { PrimaryActionBar } from "../foundation";
import { ProductionTask } from "./ProductionTask";
import { TransferStockPicker, type TransferStock } from "./TransferStockPicker";
import { TransferMovementPreview, useTransferSourceAvailability } from "./TransferMovementPreview";
import { TransferRecordDetails } from "./TransferRecordDetails";
import { TransferPieceArrival } from "./TransferPieceArrival";
import { TransferHistory } from "./TransferHistory";
import {
  ProductionPlanMedia,
  hasPendingPlanMedia,
} from "./ProductionPlanMedia";
import { useTransferOperation } from "./useTransferOperation";
import "./production-transfer.css";
const Scanner = dynamic(
  () =>
    import("@/components/os/ProductCodeScannerDialog").then(
      (module) => module.ProductCodeScannerDialog,
    ),
  { ssr: false },
);
const n = (value: number) => Number(value.toFixed(3)).toLocaleString("en-IN");
const serial = (row: TransferStock) =>
  readStockIdentity(row.stock).kind === "legacy_serial";
const groupKey = (row: TransferStock) =>
  JSON.stringify([
    row.stock.product_id,
    (row.stock as typeof row.stock & { variant_id?: string }).variant_id || "",
    row.stock.metadata?.pieceColour || "",
    row.stock.metadata?.pieceSize || "",
    row.stock.metadata?.unit || "pcs",
    serial(row) ? "" : row.stock.id,
  ]);
type View =
  "home" | "form" | "review" | "detail" | "arrival" | "discrepancy" | "result";
type Group = {
  key: string;
  name: string;
  code: string;
  unit: string;
  rows: TransferStock[];
  lines: TransferLine[];
  quantity: number;
  serialized: boolean;
};
function itemGroups(document: Transfer, stockRows: TransferStock[]): Group[] {
  const groups = new Map<string, Group>();
  for (const line of document.lines) {
    const row = stockRows.find((row) => row.stock.id === line.stockId),
      key = row ? groupKey(row) : line.id,
      group = groups.get(key) || {
        key,
        name: line.name,
        code: line.code,
        unit: line.unit,
        rows: [],
        lines: [],
        quantity: 0,
        serialized: Boolean(row && serial(row)),
      };
    group.lines.push(line);
    if (row) group.rows.push(row);
    group.quantity += line.quantity;
    groups.set(key, group);
  }
  return [...groups.values()];
}
function quantities(
  document: Transfer,
  amount: "quantity" | "received" | "outstanding" = "quantity",
) {
  const units = new Map<string, number>();
  for (const line of document.lines)
    units.set(
      line.unit,
      (units.get(line.unit) || 0) +
        (amount === "outstanding"
          ? line.quantity - line.received
          : line[amount]),
    );
  return [...units]
    .map(
      ([unit, value]) =>
        `${n(value)} ${unit === "pcs" && value === 1 ? "pc" : unit}`,
    )
    .join(" · ");
}

function transferListQuantity(document: Transfer) {
  if (!document.lines.some(line => line.received > 0) || document.status === "arrived")
    return quantities(document);
  const unit = document.lines[0].unit;
  if (!document.lines.every(line => line.unit === unit))
    return quantities(document, "received") + " received of " + quantities(document);
  const received = document.lines.reduce((total, line) => total + line.received, 0);
  const total = document.lines.reduce((sum, line) => sum + line.quantity, 0);
  return n(received) + " of " + n(total) + (unit === "pcs" ? "" : " " + unit) + " received";
}

/** Canonical operational transfer lifecycle P33–54/P59–60. All physical writes
 * use the existing atomic command and one actor/entity-scoped retained intent. */
export function TransferWorkspace({
  entity,
  data,
  disabled,
  canMove,
  records = false,
}: {
  entity: string;
  data: ProductionData;
  disabled: boolean;
  canMove: boolean;
  openHistory: (move: any) => void;
  records?: boolean;
}) {
  const auth = useAuth(),
    scope = {
      entity,
      actor: auth.user?.id || "",
      business: auth.user?.businessId || "",
    };
  const locations = data.locations.filter(
      (location) => location.company_entity_id === entity,
    ),
    place = (id: string) =>
      locations.find((location) => location.id === id)?.name ||
      "Location unavailable";
  const [view, setView] = useState<View>("home"),
    [document, setDocument] = useState<Transfer | null>(null),
    [selected, setSelected] = useState<TransferStock[]>([]),
    [choice, setChoice] = useState<"receive_now" | "dispatch">("receive_now"),
    [wanted, setWanted] = useState<Record<string, string>>({}),
    [picker, setPicker] = useState<string | null>(null),
    [scan, setScan] = useState(false),
    [showHistory, setShowHistory] = useState(false),
    [query, setQuery] = useState(""),
    [rows, setRows] = useState<Transfer[]>([]),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0),
    [arrivals, setArrivals] = useState<Record<string, string>>({}),
    [verified, setVerified] = useState<string[]>([]),
    [reason, setReason] = useState(""),
    [note, setNote] = useState(""),
    [evidence, setEvidence] = useState<string[]>([]),
    [addNote, setAddNote] = useState(false),
    [resultAction, setResultAction] =
      useState<TransferIntent["action"]>("save"),
    [resultHadArrival, setResultHadArrival] = useState(false);
  const [dismissedOperation, setDismissedOperation] = useState<string | null>(
    null,
  );
  const listGeneration = useRef(0),
    moreLock = useRef(false),
    draftReady = useRef("");
  const draftCache = `threadflo:transfer-draft:v2:${scope.business}:${scope.actor}:${entity}`;
  const evidenceCache = `threadflo:transfer-evidence:v1:${scope.business}:${scope.actor}:${entity}:${document?.id || ""}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(evidenceCache) || "[]");
      setEvidence(
        Array.isArray(saved) && saved.every((id) => typeof id === "string")
          ? saved
          : [],
      );
    } catch {
      setError("Photo references remain on this device but could not be read.");
    }
  }, [evidenceCache]);
  const operation = useTransferOperation(scope, (saved, request) => {
    setDocument(saved);
    setResultAction(request.action);
    setResultHadArrival(
      request.document.lines.some((line) => line.received > 0),
    );
    setView(request.action === "save" ? "form" : "result");
    setWanted({});
    setArrivals({});
    setVerified([]);
    setError("");
    setRefresh((value) => value + 1);
    try {
      if (request.action !== "save") localStorage.removeItem(draftCache);
      if (request.action === "discrepancy")
        localStorage.removeItem(
          `threadflo:transfer-evidence:v1:${scope.business}:${scope.actor}:${entity}:${request.document.id}`,
        );
    } catch {
      /* Original operation recovery still reopens its immutable result. */
    }
  });
  const locked =
    disabled ||
    operation.busy ||
    Boolean(operation.pending) ||
    operation.corrupt ||
    !operation.ready;
  useEffect(() => {
    setView("home");
    setDocument(null);
    setSelected([]);
    setWanted({});
    setPicker(null);
    setError("");
    draftReady.current = "";
    try {
      const saved = JSON.parse(localStorage.getItem(draftCache) || "null");
      if (
        saved?.actor === scope.actor &&
        saved?.business === scope.business &&
        saved?.document?.entity === entity &&
        validTransferIntent({
          entity,
          operation: crypto.randomUUID(),
          action: "save",
          document: saved.document,
        })
      ) {
        setDocument(saved.document);
        setSelected(
          Array.isArray(saved.selected)
            ? saved.selected.filter(
                (row: TransferStock) =>
                  row.stock?.company_entity_id === entity &&
                  saved.document.lines.some(
                    (line: TransferLine) => line.stockId === row.stock.id,
                  ),
              )
            : [],
        );
        setChoice(saved.choice === "dispatch" ? "dispatch" : "receive_now");
        setWanted(saved.wanted || {});
        setView("form");
      }
    } catch {
      setError(
        "The retained draft could not be read. Your device copy has not been removed.",
      );
    }
    draftReady.current = draftCache;
  }, [draftCache, entity, scope.actor, scope.business]);
  useEffect(() => {
    if (
      draftReady.current !== draftCache ||
      !document ||
      document.status !== "draft" ||
      operation.pending
    )
      return;
    try {
      localStorage.setItem(
        draftCache,
        JSON.stringify({
          actor: scope.actor,
          business: scope.business,
          document,
          selected,
          choice,
          wanted,
        }),
      );
    } catch {
      setError(
        "Device draft storage is unavailable. Save the draft before leaving.",
      );
    }
  }, [
    draftCache,
    document,
    selected,
    choice,
    wanted,
    scope.actor,
    scope.business,
    operation.pending,
  ]);
  async function fetchRows(offset: number, signal?: AbortSignal) {
    const params = new URLSearchParams({
        entity,
        q: query,
        state: records ? "completed" : "active",
        offset: String(offset),
      }),
      response = await fetch(`/api/production/transfers?${params}`, {
        cache: "no-store",
        signal,
      }),
      body = await response.json();
    if (!response.ok) throw Error(body.error || "Transfers unavailable");
    return body as { transfers: Transfer[]; next: number | null };
  }
  useEffect(() => {
    const controller = new AbortController();
    ++listGeneration.current;
    setLoading(true);
    setRows([]);
    const timer = setTimeout(() => {
      void fetchRows(0, controller.signal)
        .then((body) => {
          if (!controller.signal.aborted) {
            setRows(body.transfers);
            setNext(body.next);
          }
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // Scope, query and refresh reset paging; a late response cannot replace a new list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, query, records, refresh]);
  async function more() {
    if (moreLock.current || next === null) return;
    const generation = listGeneration.current;
    moreLock.current = true;
    setLoading(true);
    try {
      const body = await fetchRows(next);
      if (generation === listGeneration.current) {
        setRows((old) => [
          ...old,
          ...body.transfers.filter(
            (row) => !old.some((prior) => prior.id === row.id),
          ),
        ]);
        setNext(body.next);
      }
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      moreLock.current = false;
      setLoading(false);
    }
  }
  function home() {
    if (operation.busy || operation.pending) return;
    setView("home");
    setError("");
    setPicker(null);
    setScan(false);
    setRefresh((value) => value + 1);
  }
  function newTransfer() {
    if (locked || !canMove) return;
    const from =
        locations.find((location) => location.is_default)?.id ||
        locations[0]?.id ||
        "",
      to = locations.find((location) => location.id !== from)?.id || "";
    setDocument({
      id: crypto.randomUUID(),
      entity,
      reference: "Draft transfer",
      revision: 0,
      status: "draft",
      from,
      to,
      date: accountingToday(),
      lines: [],
      createdBy: scope.actor,
      createdAt: "",
      updatedAt: "",
    });
    setSelected([]);
    setWanted({});
    setChoice("receive_now");
    setView("form");
    setError("");
  }
  async function open(row: Transfer, receive = false) {
    if (locked) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
          `/api/production/transfers?${new URLSearchParams({ entity, id: row.id })}`,
          { cache: "no-store" },
        ),
        body = await response.json();
      if (!response.ok || !body.transfers?.[0])
        throw Error(body.error || "Transfer unavailable");
      const current = body.transfers[0] as Transfer;
      setDocument(current);
      setSelected(
        current.lines.flatMap((line) => {
          const stock = body.stocks?.find(
            (stock: TransferStock["stock"]) =>
              stock.id ===
              (current.status === "draft" ? line.stockId : line.custodyId),
          );
          return stock
            ? [
                {
                  stock: { ...stock, id: line.stockId },
                  name: line.name,
                  code: line.code,
                },
              ]
            : [];
        }),
      );
      setWanted({});
      setArrivals({});
      setVerified([]);
      setView(
        current.status === "draft"
          ? "form"
          : receive && current.status === "in_transit"
            ? "arrival"
            : "detail",
      );
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setLoading(false);
    }
  }
  function selectItems(items: TransferStock[], group?: string) {
    if (!document) return;
    const retained = group
        ? selected.filter((row) => groupKey(row) !== group)
        : [],
      all = [...retained, ...items],
      old = new Map(document.lines.map((line) => [line.stockId, line]));
    setSelected(all);
    setDocument({
      ...document,
      lines: all.map(
        (row) =>
          old.get(row.stock.id) || {
            id: crypto.randomUUID(),
            stockId: row.stock.id,
            productId: row.stock.product_id,
            name: row.name,
            code: row.code,
            unit: String(row.stock.metadata?.unit || "pcs"),
            quantity: 1,
            received: 0,
          },
      ),
    });
    setWanted(previous => group ? Object.fromEntries(Object.entries(previous).filter(([key]) => key !== group)) : {});
    setPicker(null);
    setError("");
  }
  const groups = document ? itemGroups(document, selected) : [];
  const balances = useTransferSourceAvailability(entity, document?.from || "", view === "form" ? groups : []);
  const pickerGroup = groups.find(group => group.key === picker);
  const availability = (group: Group) => group.serialized ? balances[group.key] : group.rows[0]?.stock.quantity;
  const issues = new Map<string, string>();
  for (const group of groups) {
    const want = Number(wanted[group.key] ?? group.quantity);
    const limit = availability(group);
    if (!Number.isFinite(want) || want <= 0) {
      issues.set(group.key, `Enter a positive quantity for ${group.name}.`);
    } else if (limit !== undefined && want > limit && (!group.serialized || want !== group.lines.length)) {
      issues.set(group.key, `Only ${n(limit)} ${group.unit} are available at ${place(document!.from)}. Reduce the quantity.`);
    } else if (group.serialized && (!Number.isInteger(want) || want !== group.lines.length)) {
      issues.set(group.key, `Select ${n(want)} actual barcodes for ${group.name}; ${group.lines.length} selected.`);
    }
  }
  const valid =
    document &&
    locations.some((location) => location.id === document.from) &&
    locations.some((location) => location.id === document.to) &&
    document.from !== document.to &&
    document.lines.length > 0 &&
    !issues.size &&
    Number.isFinite(Date.parse(document.date)) &&
    new Date(document.date).toISOString().slice(0, 10) === document.date;
  function quantityChange(group: Group, value: string) {
    setWanted((old) => ({ ...old, [group.key]: value }));
    if (!document || group.serialized || group.lines.length !== 1) return;
    const q = Number(value);
    if (Number.isFinite(q))
      setDocument({
        ...document,
        lines: document.lines.map((line) =>
          line.id === group.lines[0].id ? { ...line, quantity: q } : line,
        ),
      });
  }
  async function submit(action: TransferIntent["action"]) {
    if (!document || locked || !canMove) return;
    if (action === "discrepancy")
      try {
        if (await hasPendingPlanMedia(scope.actor, entity, document.id)) {
          setError(
            "Retry the retained discrepancy photo before recording this report.",
          );
          return;
        }
      } catch {
        setError("Could not verify the retained photo. Nothing submitted.");
        return;
      }
    const request: TransferIntent = {
      entity,
      operation: crypto.randomUUID(),
      action,
      document: structuredClone(document),
      ...(action === "arrive"
        ? {
            arrivals: document.lines.map((line) => ({
              id: line.id,
              quantity: Number(arrivals[line.id] || 0),
            })),
          }
        : {}),
      ...(action === "discrepancy"
        ? {
            discrepancy: {
              ...(evidence.length ? { attachmentIds: evidence } : {}),
              reason: [reason.trim(), note.trim()].filter(Boolean).join("\n"),
              lines: document.lines.map((line) => ({
                id: line.id,
                quantity: Number(arrivals[line.id] || 0),
              })),
            },
          }
        : {}),
    };
    await operation.submit(request);
  }
  async function scanValue(value: string, signal:AbortSignal) {
    if (!document) {
      setQuery(value);
      return true;
    }
    if (view === "arrival") {
      const matches = document.lines.filter(line => line.received < line.quantity && [
        selected.find(row=>row.stock.id===line.stockId)?.stock.barcode,
        data.stocks.find(stock=>stock.id===line.custodyId || stock.id===line.stockId)?.barcode,
      ].some(label=>sameLabel(label,value)));
      if(matches.length>1)return {kind:"ambiguous" as const,title:"Several outstanding pieces match",detail:"Select the exact transfer line."};
      const line=matches[0];
      if (!line) {
        return {kind:"ineligible" as const,title:"No outstanding piece on this transfer",detail:value};
      }
      setVerified((old) => (old.includes(line.id) ? old : [...old, line.id]));
      setArrivals((old) => ({ ...old, [line.id]: "1" }));
      return true;
    }
    const params = new URLSearchParams({
        entity,
        location: document.from,
        mode: "move",
        scope: "store",
        q: value,
        offset: "0",
      }),
      response = await fetch(`/api/production/stock/search?${params}`, {
        signal, cache: "no-store",
      }),
      body = await response.json();
    if (!response.ok) throw Error(body.error || "Inventory unavailable");
    signal.throwIfAborted();
    const matches = body.stocks?.filter(
      (row: TransferStock["stock"]) =>
        sameLabel(row.barcode,value) || sameLabel(row.sku,value),
    );
    if(matches?.length>1)return {kind:"ambiguous" as const,title:"Several lots share this code",detail:"Choose the exact stock from the source list."};
    const stock=matches?.[0];
    if (!stock) {
      return {kind:"ineligible" as const,title:"Unavailable at the selected source",detail:value};
    }
    if (selected.some((row) => row.stock.id === stock.id)) return true;
    const product = body.products?.find(
      (row: { id: string }) => row.id === stock.product_id,
    );
    selectItems([
      ...selected,
      {
        stock,
        name: product?.title || stock.sku || "Item",
        code: String(
          product?.metadata?.business_product_code || stock.sku || "",
        ),
      },
    ]);
    return true;
  }
  const savedRecord = view === "detail" || view === "result";
  const receiptAction =
    savedRecord &&
    document?.status === "in_transit" &&
    !(view === "result" && resultAction === "discrepancy");
  const measuredRecord = receiptAction && document.lines.length > 0 && document.lines.every(line => line.unit === "m");
  const receiveInDock = receiptAction && !measuredRecord;
  const pending = operation.pending;
  const recoveryOpen =
    operation.corrupt || (pending && dismissedOperation !== pending.operation);
  function leaveRecovery() {
    if (!pending || operation.busy || operation.corrupt) return;
    setDismissedOperation(pending.operation);
    setView("home");
  }
  const search = (
    <div className="tf-approved-context-search">
      <ApprovedIcon name="search" />
      <input
        aria-label={
          view === "home" ? "Search transfers" : "Search transfer item"
        }
        placeholder={
          view === "home"
            ? records
              ? "Search transfers"
              : "Search transfers"
            : "Search or scan item barcode"
        }
        maxLength={200}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onFocus={() => {
          if (view === "form") setPicker("");
        }}
      />
      <span className="production-search-divider" />
      <button
        type="button"
        className="tf-approved-scan"
        aria-label="Scan transfer barcode"
        disabled={locked}
        onClick={() => setScan(true)}
      >
        <ApprovedIcon name="scan" />
      </button>
    </div>
  );
  const contextCard = (doc: Transfer, status?: string) => (
    <section className="production-transfer-context">
      <div>
        <strong>
          {doc.reference}
          {status ? ` · ${status}` : ""}
        </strong>
        {!status ? (
          <small>
            {doc.status === "arrived"
              ? "Arrived"
              : doc.lines.some((line) => line.received > 0)
                ? "Partially received"
                : doc.status === "draft"
                  ? "Draft"
                  : "In transit"}
          </small>
        ) : null}
      </div>
      {status ? <p>{doc.date}</p> : null}
      <div>
        <span>From</span>
        <small>{place(doc.from)}</small>
      </div>
      <div>
        <span>To</span>
        <small>{place(doc.to)}</small>
      </div>
      {doc.lines.map((line) => (
        <div key={line.id}>
          <span>{line.name}</span>
          <small>
            {n(line.quantity)} {line.unit}
            {line.received && line.received < line.quantity
              ? ` · ${n(line.received)} arrived`
              : ""}
          </small>
        </div>
      ))}
    </section>
  );
  const remaining =
      document?.lines.filter((line) => line.quantity > line.received) || [],
    arrivalTotal = remaining.reduce(
      (sum, line) => sum + Number(arrivals[line.id] || 0),
      0,
    ),
    priorReceived = document?.lines.some((line) => line.received > 0),
    arrivalValid =
      arrivalTotal > 0 &&
      remaining.every((line) => {
        const q = Number(arrivals[line.id] || 0),
          stock = selected.find((row) => row.stock.id === line.stockId)?.stock,
          isPiece = Boolean(
            stock && String(stock.metadata?.physicalIdentityVersion) === "1",
          );
        return (
          Boolean(stock) &&
          Number.isFinite(q) &&
          q >= 0 &&
          q <= line.quantity - line.received &&
          (!isPiece || q === 0 || (q === 1 && verified.includes(line.id)))
        );
      });
  const arrivalPieces =
    view === "arrival"
      ? remaining.flatMap((line) => {
          const row = selected.find((item) => item.stock.id === line.stockId);
          return row && serial(row) && row.stock.barcode
            ? [{ line, barcode: row.stock.barcode }]
            : [];
        })
      : [];
  const pieceArrival =
    arrivalPieces.length > 0 && arrivalPieces.length === remaining.length;
  const piecesOnly = Boolean(
    document?.lines.every((line) => line.unit === "pcs"),
  );
  const receivedCount =
    document?.lines.reduce((count, line) => count + line.received, 0) ?? 0;
  const transferCount =
    document?.lines.reduce((count, line) => count + line.quantity, 0) ?? 0;
  const outstandingCount = transferCount - receivedCount;
  const remainingAction = piecesOnly
    ? outstandingCount === 1
      ? "Receive remaining piece"
      : "Receive remaining pieces"
    : "Receive remaining goods";
  const reported = new Map<string, number>();
  for (const entry of document?.discrepancies ?? [])
    for (const line of entry.lines)
      reported.set(line.id, (reported.get(line.id) ?? 0) + line.quantity);
  const stockById = new Map(selected.map((row) => [row.stock.id, row]));
  const barcodes = new Map<string, string>();
  for (const line of document?.lines ?? []) {
    const row = stockById.get(line.stockId);
    if (row && serial(row) && row.stock.barcode)
      barcodes.set(line.id, row.stock.barcode);
  }
  const reportable = remaining
    .map((line) => ({
      line,
      barcode: barcodes.get(line.id),
      max: Math.max(
        0,
        line.quantity - line.received - (reported.get(line.id) ?? 0),
      ),
    }))
    .filter((row) => row.max > 0);
  const reportValid =
    Boolean(reason.trim()) &&
    arrivalTotal > 0 &&
    remaining.every((line) => {
      const amount = Number(arrivals[line.id] || 0);
      return (
        Number.isFinite(amount) &&
        amount >= 0 &&
        amount <=
          Math.max(
            0,
            line.quantity - line.received - (reported.get(line.id) ?? 0),
          ) &&
        (line.unit !== "pcs" || Number.isInteger(amount))
      );
    });
  function openReport() {
    const single =
      reportable.length === 1 &&
      reportable[0].barcode &&
      reportable[0].max === 1;
    setArrivals(single ? { [reportable[0].line.id]: "1" } : {});
    setReason("");
    setNote("");
    setAddNote(false);
    setView("discrepancy");
  }
  const unresolved = remaining.filter(
    (line) => (reported.get(line.id) ?? 0) > 0,
  );
  let recordStatus =
    document?.status === "arrived"
      ? "Arrived · destination receipt confirmed"
      : "In transit · awaiting arrival";
  if (
    document?.status === "arrived" &&
    resultAction === "receive_now" &&
    view === "result"
  )
    recordStatus = "Completed · " + document.date;
  if (
    view === "result" &&
    document?.status === "arrived" &&
    resultAction === "arrive" &&
    resultHadArrival
  )
    recordStatus = "Completed · remaining arrival confirmed";
  if (document?.status === "in_transit" && priorReceived)
    recordStatus =
      "Partially received · " +
      (piecesOnly
        ? n(receivedCount) + " of " + n(transferCount)
        : quantities(document, "received") + " received");
  if (unresolved.length)
    recordStatus = unresolved.every((line) => barcodes.has(line.id))
      ? "Discrepancy open · " + unresolved.length + " unresolved"
      : "Discrepancy recorded · goods outstanding";
  const callout = (text: string) => (
    <p className="production-transfer-callout">{text}</p>
  );
  return (
    <>
      <section
        className="production-transfer-home"
        aria-label={records ? "Completed transfers" : "Active transfers"}
      >
        {search}
        <h2 className="production-transfer-section-title">
          {records ? "Completed transfers" : "Active transfers"}
        </h2>
        {error && view === "home" ? (
          <p role="alert">
            {error}
            <Button onClick={() => setRefresh((value) => value + 1)}>
              Retry transfers
            </Button>
          </p>
        ) : null}
        {loading ? <p role="status">Loading transfers…</p> : null}
        {!loading && !error && !rows.length ? (
          <p className="production-caption">
            {query
              ? "No matching transfers."
              : records
                ? "No completed transfers."
                : "No active transfers."}
          </p>
        ) : null}
        {rows.map((row) => (
          <button
            type="button"
            className={
              records
                ? "production-transfer-list-card production-transfer-record-row"
                : "tf-directory-row production-transfer-list-card"
            }
            key={row.id}
            disabled={locked}
            onClick={() => void open(row)}
          >
            {records ? (
              <>
                <span className="production-transfer-row-copy">
                  <strong>{row.reference} · Completed</strong>
                  <small>
                    {place(row.from)} → {place(row.to)} · {quantities(row)} ·{" "}
                    {new Date(`${row.date}T00:00:00`).toLocaleDateString(
                      "en-IN",
                      { day: "numeric", month: "short" },
                    )}
                  </small>
                </span>
                <Image
                  src="/approved/icons/filter-chevron.svg"
                  width={16}
                  height={16}
                  alt=""
                />
              </>
            ) : (
              <>
                <RecordIdentity
                  name={`${row.reference} · ${
                    row.status === "draft"
                      ? "Draft"
                      : row.status === "arrived"
                        ? "Arrived"
                        : row.discrepancies?.length
                          ? "Discrepancy open"
                          : row.lines.some((line) => line.received > 0)
                            ? "Partial arrival"
                            : "In transit"
                  }`}
                  detail={`${place(row.from)} → ${place(row.to)} · ${transferListQuantity(row)}`}
                />
                <Image
                  src="/approved/icons/people-chevron.svg"
                  width={16}
                  height={16}
                  alt=""
                />
              </>
            )}
          </button>
        ))}
        {next !== null ? (
          <Button disabled={loading} onClick={() => void more()}>
            Load more transfers
          </Button>
        ) : null}
      </section>
      {!records || (pending && !recoveryOpen) ? (
        <PrimaryActionBar className="production-home-dock">
          {pending && !recoveryOpen && (
            <Button
              variant="primary"
              onClick={() => setDismissedOperation(null)}
            >
              Check transfer status
            </Button>
          )}
          {!records && <Button
            variant={pending ? undefined : "primary"}
            disabled={locked || !canMove}
            onClick={newTransfer}
          >
            New Transfer
          </Button>}
        </PrimaryActionBar>
      ) : null}
      {recoveryOpen ? (
        <ProductionTask
          title="Check transfer status"
          context={pending?.document.reference}
          node="2941:24942"
          className="production-transfer-task transfer-record-v3"
          locked={operation.busy || operation.corrupt}
          onBack={leaveRecovery}
          footer={
            <>
              <Button
                variant="primary"
                disabled={operation.busy || operation.corrupt}
                loading={operation.busy}
                onClick={() =>
                  void (operation.absent
                    ? operation.submit()
                    : operation.check())
                }
              >
                {operation.absent
                  ? "Retry original transfer"
                  : "Check transfer status"}
              </Button>
              {pending && !operation.corrupt && (
                <Button disabled={operation.busy} onClick={leaveRecovery}>
                  Back
                </Button>
              )}
            </>
          }
        >
          <section className="transfer-saved-record transfer-document">
            <p className="transfer-operational-status">
              {operation.busy
                ? "Checking the original transfer…"
                : "Submission interrupted · outcome unknown"}
            </p>
            {pending && (
              <>
                <h2>Selected items</h2>
                {itemGroups(pending.document, selected).map((group) => (
                  <div key={group.key}>
                    <span>{group.name}</span>
                    <span>
                      {n(group.quantity)} {group.unit}
                    </span>
                  </div>
                ))}
                {pending.document.lines.every((line) =>
                  barcodes.has(line.id),
                ) && (
                  <div>
                    <span>Barcodes verified</span>
                    <span>{pending.document.lines.length}</span>
                  </div>
                )}
              </>
            )}
            <h2>Posting status</h2>
            <div>
              <span>
                {pending?.action === "dispatch"
                  ? "Dispatch request"
                  : "Transfer request"}
              </span>
              <span>
                {operation.absent
                  ? "Not recorded at last check"
                  : "Not confirmed"}
              </span>
            </div>
            <div>
              <span>Stock effect</span>
              <span>
                {operation.absent ? "Not recorded at last check" : "Unknown"}
              </span>
            </div>
            <p className="production-caption">
              Check the existing request before retrying. Do not submit a second
              transfer until the outcome is known.
            </p>
          </section>
          {operation.error && (operation.corrupt || !/failed to fetch|networkerror|load failed/i.test(operation.error)
            ? <p role="alert">{operation.error}</p>
            : <details className="transfer-check-details"><summary>Request details</summary>
                <p>{operation.error}</p></details>)}
        </ProductionTask>
      ) : document && view !== "home" ? (
        <ProductionTask
          title={
            view === "form"
              ? "New Transfer"
              : view === "review"
                ? "Review transfer"
                : view === "discrepancy"
                  ? "Report discrepancy"
                  : view === "arrival"
                    ? priorReceived && !pieceArrival
                      ? remainingAction
                      : "Receive transfer"
                    : "Transfer record"
          }
          context={
            view === "review"
              ? `${document.reference} · ${place(document.from)} → ${place(document.to)}`
              : savedRecord || pieceArrival || view === "discrepancy"
                ? document.reference
                : undefined
          }
          className={`production-transfer-task ${view === "review" ? "production-transfer-review" : ""} ${savedRecord || pieceArrival || view === "discrepancy" ? "transfer-record-v3" : view === "review" || view === "form" ? "transfer-editor-v3" : ""}`}
          node={
            view === "form"
              ? issues.size
                ? "2435:5780"
                : groups.length &&
                    groups.every((group) =>
                      [
                        "m",
                        "mtr",
                        "metre",
                        "meter",
                        "kg",
                        "g",
                        "l",
                        "litre",
                      ].includes(group.unit.toLowerCase()),
                    )
                  ? "2435:5727"
                  : choice === "dispatch"
                    ? "2435:5425"
                    : "2435:5351"
              : view === "review"
                ? groups.length &&
                  groups.every((group) =>
                    [
                      "m",
                      "mtr",
                      "metre",
                      "meter",
                      "kg",
                      "g",
                      "l",
                      "litre",
                    ].includes(group.unit.toLowerCase()),
                  )
                  ? "2435:5756"
                  : choice === "dispatch"
                    ? "2435:5454"
                    : "2435:5380"
                : view === "arrival"
                  ? priorReceived
                    ? "2435:5599"
                    : arrivalTotal > 0 &&
                        arrivalTotal <
                          remaining.reduce(
                            (sum, line) => sum + line.quantity - line.received,
                            0,
                          )
                      ? "2435:5549"
                      : "2435:5499"
                  : view === "discrepancy"
                    ? "2435:5628"
                    : view === "result"
                      ? resultAction === "dispatch"
                        ? "2435:5478"
                        : resultAction === "discrepancy"
                          ? "2435:5661"
                          : document.status === "in_transit"
                            ? "2435:5578"
                            : resultAction === "receive_now"
                              ? "2435:5404"
                              : resultHadArrival
                                ? "2435:7227"
                                : "2435:5528"
                      : "2435:5706"
          }
          locked={operation.busy}
          onBack={() => {
            if (view === "review") setView("form");
            else if (view === "arrival" || view === "discrepancy")
              setView("detail");
            else home();
          }}
          footer={
            <>
              <Button
                variant="primary"
                disabled={
                  locked ||
                  (!canMove &&
                    ["form", "review", "arrival", "discrepancy"].includes(
                      view,
                    )) ||
                  (receiveInDock && (!canMove || loading)) ||
                  (view === "form" && !valid) ||
                  (view === "arrival" && !arrivalValid) ||
                  (view === "discrepancy" && !reportValid)
                }
                loading={operation.busy}
                onClick={() => {
                  if (view === "form") setView("review");
                  else if (view === "review") void submit(choice);
                  else if (receiveInDock) void open(document, true);
                  else if (view === "arrival") void submit("arrive");
                  else if (view === "discrepancy") void submit("discrepancy");
                  else home();
                }}
              >
                {view === "form"
                  ? "Review transfer"
                  : view === "review"
                    ? choice === "receive_now"
                      ? "Complete transfer"
                      : "Dispatch transfer"
                    : view === "arrival"
                      ? priorReceived
                        ? pieceArrival
                          ? "Confirm arrival"
                          : "Confirm remaining arrival"
                        : arrivalTotal <
                            remaining.reduce(
                              (sum, line) =>
                                sum + line.quantity - line.received,
                              0,
                            )
                          ? "Record partial receipt"
                          : "Confirm arrival"
                      : view === "discrepancy"
                        ? "Record discrepancy"
                        : receiveInDock
                          ? priorReceived
                            ? remainingAction
                            : "Receive transfer"
                          : "Done"}
              </Button>
              {view === "form" && (
                <Button
                  disabled={!valid || locked || !canMove}
                  onClick={() => void submit("save")}
                >
                  Save draft
                </Button>
              )}
              {view === "review" && (
                <Button disabled={locked} onClick={() => setView("form")}>
                  Back to transfer
                </Button>
              )}
              {receiveInDock && <Button onClick={home}>Done</Button>}
              {view === "arrival" && (
                <Button
                  disabled={operation.busy}
                  onClick={() => setView("detail")}
                >
                  {priorReceived && pieceArrival ? "Back" : "View transfer"}
                </Button>
              )}
              {view === "discrepancy" ? (
                <Button onClick={() => setView("detail")}>
                  Back to transfer
                </Button>
              ) : null}
            </>
          }
        >
          {error || operation.error ? (
            <p role="alert">{error || operation.error}</p>
          ) : null}
          {view === "form" ? (
            <>
              <section className="production-transfer-context production-transfer-locations">
                <label>
                  <span>From</span>
                  <select
                    aria-label="Transfer from"
                    disabled={locked || document.lines.length > 0}
                    value={document.from}
                    onChange={(event) => {
                      setDocument({
                        ...document,
                        from: event.target.value,
                        to:
                          document.to === event.target.value ? "" : document.to,
                      });
                      setSelected([]);
                    }}
                  >
                    {!document.from ? (
                      <option value="">Choose location</option>
                    ) : null}
                    {locations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>To</span>
                  <select
                    aria-label="Transfer to"
                    value={document.to}
                    onChange={(event) =>
                      setDocument({ ...document, to: event.target.value })
                    }
                  >
                    <option value="">Choose location</option>
                    {locations
                      .filter((location) => location.id !== document.from)
                      .map((location) => (
                        <option key={location.id} value={location.id}>
                          {location.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  <span>Transfer date</span>
                  <input
                    type="date"
                    aria-label="Transfer date"
                    value={document.date}
                    onChange={(event) =>
                      setDocument({ ...document, date: event.target.value })
                    }
                  />
                </label>
              </section>
              {search}
              {groups.map((group) => (
                <section className="production-transfer-item" key={group.key}>
                  <button type="button" className="transfer-item-identity"
                    onClick={() => setPicker(group.serialized ? group.key : "")}>
                    <RecordIdentity name={group.name} detail={[
                      group.code, availability(group) !== undefined ? `${n(availability(group)!)} ${group.unit} available` : "",
                    ].filter(Boolean).join(" · ")} />
                    <Image src="/approved/icons/people-chevron.svg" width={16} height={16} alt="" />
                  </button>
                  <label className="production-transfer-field">
                    <span>
                      {group.unit === "m"
                        ? "Quantity · metres"
                        : group.unit === "pcs"
                          ? "Pieces to move"
                          : `Quantity to move · ${group.unit}`}
                    </span>
                    <input
                      aria-label={`Quantity to move ${group.name}`}
                      aria-invalid={issues.has(group.key) || undefined}
                      type="number"
                      min="0"
                      step={group.unit === "pcs" ? "1" : "0.001"}
                      value={wanted[group.key] ?? String(group.quantity)}
                      onChange={(event) =>
                        quantityChange(group, event.target.value)
                      }
                    />
                  </label>
                  {group.serialized && <button
                    className="transfer-item-identity transfer-barcode-row" type="button" onClick={() => setPicker(group.key)}>
                    <RecordIdentity name="Select barcodes" detail={availability(group) !== undefined && Number(wanted[group.key] ?? group.quantity) > availability(group)!
                      ? `Only ${n(availability(group)!)} pieces available`
                      : `${group.lines.length} of ${wanted[group.key] ?? n(group.quantity)} verified`} />
                    <Image src="/approved/icons/people-chevron.svg" width={16} height={16} alt="" />
                  </button>}
                  {issues.has(group.key) && <p className="production-caption transfer-quantity-error" role="alert">{issues.get(group.key)}</p>}
                </section>
              ))}
              <button
                type="button"
                className="production-transfer-add"
                disabled={!document.from || locked}
                onClick={() => setPicker("")}
              >
                <Image
                  src="/approved/icons/production-add.svg"
                  width="15"
                  height="15"
                  alt=""
                />{" "}
                Add item
              </button>
                <>
                  <p className="production-transfer-prompt">
                    When will the{" "}
                    {groups.every((group) => group.unit === "pcs")
                      ? "items"
                      : "material"}{" "}
                    be received?
                  </p>
                  {(["receive_now", "dispatch"] as const).map((action) => (
                    <button
                      type="button"
                      className="production-transfer-choice"
                      aria-pressed={choice === action}
                      key={action}
                      onClick={() => setChoice(action)}
                    >
                      <span>
                        <strong>
                          {action === "receive_now"
                            ? "Receive now"
                            : "Dispatch now"}
                        </strong>
                      </span>
                      <small>
                        {action === "receive_now"
                          ? `Already physically at ${place(document.to)}`
                          : "Confirm destination arrival in a second step"}
                      </small>
                    </button>
                  ))}
                </>
            </>
          ) : view === "review" ? (
            <>
              <p className="transfer-operational-status">
                {choice === "receive_now"
                  ? "Immediate transfer · already at destination"
                  : `Dispatch to ${place(document.to)}`}
              </p>
              <h2>Items selected</h2>
              {groups.map((group) => (
                <section
                  className="production-transfer-review-card"
                  key={group.key}
                >
                  <div>
                    <span>{group.name}</span>
                    <span>
                      {n(group.quantity)} {group.unit}
                    </span>
                  </div>
                  {group.serialized && <div>
                    <span>Individual barcodes</span>
                    <span>{group.lines.length} verified</span>
                  </div>}
                </section>
              ))}
              <h2>Stock movement</h2>
              <TransferMovementPreview
                entity={entity}
                from={document.from}
                to={document.to}
                fromName={place(document.from)}
                toName={place(document.to)}
                immediate={choice === "receive_now"}
                sample={
                  groups.length === 1 &&
                  groups[0].rows.every((r) => r.stock.status === "in_stock")
                    ? groups[0].rows[0]?.stock
                    : undefined
                }
                amount={groups.length === 1 ? groups[0].quantity : 0}
                unit={groups.length === 1 ? groups[0].unit : undefined}
                quantities={quantities(document)}
              />
              <p className="production-caption">
                {choice === "receive_now"
                  ? "Both source and destination update together only after arrival is verified."
                  : "Destination stock remains unavailable until arrival is confirmed."}
              </p>
            </>
          ) : pieceArrival ? (
            <TransferPieceArrival
              receivedBefore={receivedCount}
              from={place(document.from)}
              to={place(document.to)}
              pieces={arrivalPieces}
              verified={verified}
              arrivals={arrivals}
              onScan={() => setScan(true)}
              onQuantity={(id, value) =>
                setArrivals((old) => ({ ...old, [id]: value }))
              }
              onReport={openReport}
            />
          ) : savedRecord ? (
            <>
            <TransferRecordDetails
              document={document}
              from={place(document.from)}
              to={place(document.to)}
              status={recordStatus}
              received={quantities(document, "received")}
              outstanding={quantities(document, "outstanding")}
              barcodes={barcodes}
              canReport={canMove && !locked}
              onReport={openReport}
              onHistory={() => setShowHistory(true)}
              reportLabel={
                reportable.length && (priorReceived || view === "detail")
                  ? reportable.length === 1 && reportable[0].barcode
                    ? "One outstanding piece"
                    : quantities(document, "outstanding") + " outstanding"
                  : undefined
              }
            />
            {measuredRecord && <details className="transfer-check-details"><summary>Arrival actions</summary>
              <Button disabled={locked || !canMove || loading} onClick={() => void open(document, true)}>{priorReceived ? remainingAction : "Receive transfer"}</Button>
            </details>}
            </>
          ) : view === "discrepancy" ? (
            <section className="transfer-saved-record transfer-document transfer-report-form">
              <p className="transfer-operational-status">
                {piecesOnly
                  ? n(receivedCount)
                  : quantities(document, "received")}{" "}
                received ·{" "}
                {piecesOnly
                  ? n(outstandingCount)
                  : quantities(document, "outstanding")}{" "}
                outstanding
              </p>
              <h2>
                {reportable.length === 1 && reportable[0].barcode
                  ? "Outstanding piece"
                  : "Outstanding items"}
              </h2>
              {reportable.map(({ line, max, barcode }) =>
                barcode && max === 1 ? (
                  <label className="transfer-report-piece" key={line.id}>
                    <input
                      type="checkbox"
                      aria-label={"Not received " + barcode}
                      checked={arrivals[line.id] === "1"}
                      onChange={(e) =>
                        setArrivals((old) => ({
                          ...old,
                          [line.id]: e.target.checked ? "1" : "0",
                        }))
                      }
                    />
                    <span>
                      {barcode}
                      <small>{line.name}</small>
                    </span>
                    <span>1 pc</span>
                  </label>
                ) : (
                  <label className="production-transfer-field" key={line.id}>
                    <span>
                      {line.name} · {n(max)} {line.unit} outstanding
                    </span>
                    <input
                      aria-label={"Not received " + line.name}
                      type="number"
                      min="0"
                      max={max}
                      step={line.unit === "pcs" ? "1" : "0.001"}
                      value={arrivals[line.id] ?? ""}
                      onChange={(e) =>
                        setArrivals((old) => ({
                          ...old,
                          [line.id]: e.target.value,
                        }))
                      }
                    />
                  </label>
                ),
              )}
              <div>
                <span>Expected at</span>
                <span>{place(document.to)}</span>
              </div>
              <label className="production-transfer-field">
                <span>Reason</span>
                <input
                  aria-label="Discrepancy reason"
                  value={reason}
                  maxLength={1500}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                onClick={() => setAddNote((value) => !value)}
                aria-expanded={addNote}
              >
                <span>
                  Photo or note<small>Add supporting evidence</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
              {addNote ? (
                <>
                  <label className="production-transfer-field">
                    <span>Evidence note</span>
                    <textarea
                      aria-label="Discrepancy evidence note"
                      maxLength={400}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                    />
                    <small>
                      Photos and notes remain linked to the original transfer.
                    </small>
                  </label>
                  <ProductionPlanMedia
                    transfer
                    entity={entity}
                    order={document.id}
                    item="discrepancy"
                    user={scope.actor}
                    ids={evidence}
                    readOnly={locked}
                    onAttach={(id) => {
                      const ids = [...new Set([...evidence, id])];
                      localStorage.setItem(evidenceCache, JSON.stringify(ids));
                      setEvidence(ids);
                    }}
                  />
                </>
              ) : null}
              <p className="production-caption">
                Reporting does not create, remove or mark stock as received.
              </p>
            </section>
          ) : (
            <>
              {contextCard(document)}
              {callout(
                "In transit · outstanding goods are unavailable at both locations",
              )}
              <div className="production-transfer-field">
                <span>Arrived at</span>
                <strong>{place(document.to)}</strong>
              </div>
              {remaining.map((line) => (
                <label className="production-transfer-field" key={line.id}>
                  <span>
                    {line.name} ·{" "}
                    {priorReceived ? "Receive more" : "Received now"} ·{" "}
                    {line.unit} · {n(line.quantity - line.received)} outstanding
                  </span>
                  <input
                    aria-label={"Received now " + line.name}
                    type="number"
                    min="0"
                    max={line.quantity - line.received}
                    step={line.unit === "pcs" ? "1" : "0.001"}
                    value={arrivals[line.id] ?? ""}
                    onChange={(e) =>
                      setArrivals((old) => ({
                        ...old,
                        [line.id]: e.target.value,
                      }))
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                className="production-transfer-quiet"
                onClick={() => setScan(true)}
              >
                Verify arrived barcode · {verified.length} scanned ›
              </button>
              <button
                type="button"
                className="production-transfer-quiet"
                disabled={!canMove || !reportable.length}
                onClick={openReport}
              >
                Report discrepancy ›
              </button>
            </>
          )}
          {picker !== null ? (
            <TransferStockPicker
              entity={entity}
              from={document.from}
              product={pickerGroup?.lines[0].productId}
              context={place(document.from) + " → " + place(document.to)}
              matchesGroup={pickerGroup ? row => groupKey(row) === pickerGroup.key : undefined}
              sourceName={place(document.from)}
              initial={
                picker
                  ? selected.filter((row) => groupKey(row) === picker)
                  : selected
              }
              onClose={() => setPicker(null)}
              onDone={(items) => selectItems(items, picker || undefined)}
            />
          ) : null}
          {scan ? (
            <Scanner
              open
              onClose={() => setScan(false)}
              title={
                view === "arrival"
                  ? "Verify arrived barcode"
                  : "Scan transfer barcode"
              }
              onScanValue={scanValue}
              keepScanning
            />
          ) : null}
          {showHistory ? (
            <TransferHistory
              document={document}
              place={place}
              onClose={() => setShowHistory(false)}
            />
          ) : null}
        </ProductionTask>
      ) : null}
      {scan && view === "home" ? (
        <Scanner
          open
          onClose={() => setScan(false)}
          title="Find transfer"
          onScanValue={async (value) => {
            setQuery(value);
            setScan(false);
            return true;
          }}
        />
      ) : null}
    </>
  );
}
