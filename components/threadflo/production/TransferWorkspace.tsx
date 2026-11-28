"use client";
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
import { TransferMovementPreview } from "./TransferMovementPreview";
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
  return [...units].map(([unit, value]) => `${n(value)} ${unit}`).join(" · ");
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
  function selectItems(items: TransferStock[], product?: string) {
    if (!document) return;
    const retained = product
        ? selected.filter((row) => row.stock.product_id !== product)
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
    setWanted({});
    setPicker(null);
    setError("");
  }
  const groups = document ? itemGroups(document, selected) : [];
  const invalid = groups.flatMap((group) => {
    const want = Number(wanted[group.key] ?? group.quantity);
    if (!Number.isFinite(want) || want <= 0)
      return [`Enter a positive quantity for ${group.name}.`];
    if (
      group.serialized &&
      (!Number.isInteger(want) || want !== group.lines.length)
    )
      return [
        `Select ${n(want)} actual barcodes for ${group.name}; ${group.lines.length} selected.`,
      ];
    if (!group.serialized) {
      const row = group.rows[0];
      if (row && want > row.stock.quantity)
        return [
          `Only ${n(row.stock.quantity)} ${group.unit} available for ${group.name}. Reduce the quantity before continuing.`,
        ];
    }
    return [];
  });
  const valid =
    document &&
    locations.some((location) => location.id === document.from) &&
    locations.some((location) => location.id === document.to) &&
    document.from !== document.to &&
    document.lines.length > 0 &&
    !invalid.length &&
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
  async function scanValue(value: string) {
    if (!document) {
      setQuery(value);
      return true;
    }
    if (view === "arrival") {
      const line = document.lines.find(
        (line) =>
          line.received < line.quantity &&
          (selected.find((row) => row.stock.id === line.stockId)?.stock
            .barcode === value ||
            data.stocks.find(
              (stock) =>
                stock.id === line.custodyId || stock.id === line.stockId,
            )?.barcode === value),
      );
      if (!line) {
        setError("This barcode is not an outstanding piece on this transfer.");
        return false;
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
        cache: "no-store",
      }),
      body = await response.json();
    if (!response.ok) throw Error(body.error || "Inventory unavailable");
    const stock = body.stocks?.find(
      (row: TransferStock["stock"]) =>
        row.barcode === value || row.sku === value,
    );
    if (!stock) {
      setError("No matching available stock at the selected source.");
      return false;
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
  const savedRecord =
    view === "result" &&
    (resultAction === "receive_now" ||
      resultAction === "dispatch" ||
      (resultAction === "arrive" && document?.status === "arrived"));
  const pending = operation.pending;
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
                <span>
                  <strong>{row.reference} · Completed</strong>
                  <Image
                    src="/approved/icons/filter-chevron.svg"
                    width={16}
                    height={16}
                    alt=""
                  />
                </span>
                <small>
                  {place(row.from)} → {place(row.to)} · {quantities(row)} ·{" "}
                  {new Date(`${row.date}T00:00:00`).toLocaleDateString(
                    "en-IN",
                    { day: "numeric", month: "short" },
                  )}
                </small>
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
                  detail={`${place(row.from)} → ${place(row.to)} · ${quantities(row)}`}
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
      {!records ? (
        <PrimaryActionBar className="production-home-dock">
          <Button
            variant="primary"
            disabled={locked || !canMove}
            onClick={newTransfer}
          >
            New Transfer
          </Button>
        </PrimaryActionBar>
      ) : null}
      {pending || operation.corrupt ? (
        <ProductionTask
          title="Check transfer status"
          context={
            pending
              ? `${pending.document.reference} · ${place(pending.document.from)} → ${place(pending.document.to)}`
              : undefined
          }
          node="2435:5807"
          className="production-transfer-task production-transfer-review"
          locked
          onBack={() => {}}
          footer={
            <Button
              variant="primary"
              disabled={operation.busy || operation.corrupt}
              loading={operation.busy}
              onClick={() =>
                void (operation.absent ? operation.submit() : operation.check())
              }
            >
              {operation.absent
                ? "Retry original transfer"
                : "Check transfer status"}
            </Button>
          }
        >
          <p>
            {operation.busy
              ? "Checking the original transfer…"
              : "Submission interrupted · outcome unknown"}
          </p>
          {pending ? (
            <section className="production-transfer-review-card">
              {pending.document.lines.map((line) => (
                <div key={line.id}>
                  <span>{line.name}</span>
                  <span>
                    {n(line.quantity)} {line.unit}
                  </span>
                </div>
              ))}
            </section>
          ) : null}
          <h2>Status check</h2>
          <section className="production-transfer-review-card">
            <div>
              <span>Transfer status</span>
              <span>
                {operation.absent
                  ? "Not recorded at last check"
                  : "Not confirmed"}
              </span>
            </div>
            <div>
              <span>Stock movement</span>
              <span>Do not assume success or failure</span>
            </div>
          </section>
          <p className="production-caption">
            Check the original request before continuing. If it is recorded, its
            original result opens. Otherwise retry only this exact request;
            never start another transfer for the same goods.
          </p>
          {operation.error ? <p role="alert">{operation.error}</p> : null}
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
                    ? priorReceived
                      ? "Receive remaining piece"
                      : "Receive transfer"
                    : savedRecord
                      ? "Transfer record"
                      : view === "result"
                        ? resultAction === "dispatch"
                          ? "Transfer dispatched"
                          : resultAction === "discrepancy"
                            ? "Discrepancy recorded"
                            : document.status === "in_transit"
                              ? "Partial receipt recorded"
                              : resultAction === "receive_now"
                                ? "Transfer completed"
                                : "Transfer received"
                        : records
                          ? "Transfer record"
                          : "Transfer details"
          }
          context={
            view === "review"
              ? `${document.reference} · ${place(document.from)} → ${place(document.to)}`
              : savedRecord || pieceArrival
                ? document.reference
                : undefined
          }
          className={`production-transfer-task ${view === "review" ? "production-transfer-review" : ""} ${savedRecord || pieceArrival ? "transfer-record-v3" : view === "review" || view === "form" ? "transfer-editor-v3" : ""}`}
          node={
            view === "form"
              ? invalid.length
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
                  (savedRecord &&
                    document.status === "in_transit" &&
                    (!canMove || loading)) ||
                  (view === "form" && !valid) ||
                  (view === "arrival" && !arrivalValid) ||
                  (view === "discrepancy" &&
                    (!reason.trim() || arrivalTotal <= 0))
                }
                loading={operation.busy}
                onClick={() => {
                  if (view === "form") setView("review");
                  else if (view === "review") void submit(choice);
                  else if (savedRecord && document.status === "in_transit")
                    void open(document, true);
                  else if (view === "arrival") void submit("arrive");
                  else if (view === "discrepancy") void submit("discrepancy");
                  else if (
                    view === "detail" &&
                    document.status === "in_transit"
                  ) {
                    setArrivals({});
                    setVerified([]);
                    setView("arrival");
                  } else home();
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
                        ? "Confirm remaining arrival"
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
                        : savedRecord
                          ? document.status === "in_transit"
                            ? "Receive transfer"
                            : "Done"
                          : view === "detail" &&
                              document.status === "in_transit"
                            ? "Receive transfer"
                            : records
                              ? "Back to records"
                              : "Back to transfers"}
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
              {savedRecord && document.status === "in_transit" && (
                <Button onClick={home}>Done</Button>
              )}
              {view === "arrival" && (
                <Button
                  disabled={operation.busy}
                  onClick={() => setView("detail")}
                >
                  View transfer
                </Button>
              )}
              {view === "discrepancy" ? (
                <button
                  type="button"
                  className="production-transfer-quiet"
                  onClick={() => setView("detail")}
                >
                  Back to transfer
                </button>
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
                  <strong>{group.name}</strong>
                  <small>
                    {group.code}
                    {group.rows.length === 1
                      ? ` · ${n(group.rows[0].stock.quantity)} ${group.unit} available at ${place(document.from)}`
                      : ""}
                  </small>
                  <label className="production-transfer-field">
                    <span>
                      {group.unit === "m"
                        ? "Metres to move"
                        : group.unit === "pcs"
                          ? "Pieces to move"
                          : `Quantity to move · ${group.unit}`}
                    </span>
                    <input
                      aria-label={`Quantity to move ${group.name}`}
                      type="number"
                      min="0"
                      step={group.unit === "pcs" ? "1" : "0.001"}
                      value={wanted[group.key] ?? String(group.quantity)}
                      onChange={(event) =>
                        quantityChange(group, event.target.value)
                      }
                    />
                  </label>
                  <button
                    className="production-transfer-quiet"
                    type="button"
                    onClick={() => setPicker(group.lines[0].productId)}
                  >
                    {group.serialized
                      ? `Select barcodes · ${group.lines.length} of ${wanted[group.key] ?? n(group.quantity)} verified ›`
                      : `Lot ${group.code} · quantity ${n(group.quantity)} ${group.unit} allocated ›`}
                  </button>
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
              {invalid.length ? (
                invalid.map((message) => (
                  <p className="production-caption" role="alert" key={message}>
                    {message}
                  </p>
                ))
              ) : (
                <>
                  <p className="production-transfer-prompt">
                    When will the{" "}
                    {groups.every((group) => group.unit === "pcs")
                      ? "pieces"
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
              )}
            </>
          ) : view === "review" ? (
            <>
              <p className="production-caption">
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
                  <div>
                    <span>
                      {group.serialized
                        ? "Individual barcodes"
                        : "Tracked by lot / stock"}
                    </span>
                    <span>
                      {group.serialized
                        ? `${group.lines.length} verified`
                        : group.code}
                    </span>
                  </div>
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
              from={place(document.from)}
              to={place(document.to)}
              pieces={arrivalPieces}
              verified={verified}
              arrivals={arrivals}
              onScan={() => setScan(true)}
              onQuantity={(id, value) =>
                setArrivals((old) => ({ ...old, [id]: value }))
              }
              onReport={() => {
                setArrivals({});
                setReason("");
                setNote("");
                setView("discrepancy");
              }}
            />
          ) : savedRecord ? (
            <div className="transfer-saved-record">
              <p className="production-caption">
                {document.status === "arrived"
                  ? resultAction === "arrive"
                    ? "Arrived · destination receipt confirmed"
                    : `Completed · ${document.date}`
                  : "In transit · awaiting arrival"}
              </p>
              <div>
                <span>From</span>
                <span>{place(document.from)}</span>
              </div>
              <div>
                <span>To</span>
                <span>{place(document.to)}</span>
              </div>
              <h2>Items</h2>
              {groups.map((group) => (
                <div key={group.key}>
                  <span>
                    {group.name}
                    <small>
                      {group.code} · {n(group.quantity)} {group.unit}
                    </small>
                  </span>
                </div>
              ))}
              <div>
                <span>Received</span>
                <span>{quantities(document, "received")}</span>
              </div>
              <div>
                <span>Outstanding</span>
                <span>{quantities(document, "outstanding")}</span>
              </div>
              <button type="button" onClick={() => setShowHistory(true)}>
                <span>
                  Stock movement history<small>View linked record</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
              {document.status === "in_transit" && (
                <p className="production-caption">
                  {document.lines.every((line) => line.unit === "pcs")
                    ? "Pieces are unavailable at both locations while in transit."
                    : "Material stays unavailable at both locations until arrival is confirmed."}
                </p>
              )}
            </div>
          ) : (
            <>
              {contextCard(
                document,
                view === "result"
                  ? resultAction === "discrepancy"
                    ? "Discrepancy open"
                    : document.status === "arrived"
                      ? "Arrived"
                      : resultAction === "dispatch"
                        ? "In transit"
                        : "Partially received"
                  : undefined,
              )}
              {view === "arrival" || view === "discrepancy" ? (
                <>
                  {callout(
                    view === "discrepancy"
                      ? "Outstanding goods remain in transit until verified or reconciled."
                      : "In transit · outstanding goods are unavailable at both locations",
                  )}
                  <div className="production-transfer-field">
                    <span>
                      {view === "discrepancy" ? "Expected at" : "Arrived at"}
                    </span>
                    <strong>{place(document.to)}</strong>
                  </div>
                  {remaining.map((line) => {
                    const reported = (document.discrepancies || [])
                        .flatMap((row) => row.lines)
                        .filter((row) => row.id === line.id)
                        .reduce((sum, row) => sum + row.quantity, 0),
                      max =
                        line.quantity -
                        line.received -
                        (view === "discrepancy" ? reported : 0);
                    return (
                      <label
                        className="production-transfer-field"
                        key={line.id}
                      >
                        <span>
                          {document.lines.length > 1 ? `${line.name} · ` : ""}
                          {view === "discrepancy"
                            ? "Not received"
                            : priorReceived
                              ? "Receive more"
                              : "Received now"}{" "}
                          · {line.unit} · {n(max)} outstanding
                        </span>
                        <input
                          aria-label={`${view === "discrepancy" ? "Not received" : "Received now"} ${line.name}`}
                          type="number"
                          min="0"
                          max={max}
                          step={line.unit === "pcs" ? "1" : "0.001"}
                          value={arrivals[line.id] ?? ""}
                          onChange={(event) =>
                            setArrivals((old) => ({
                              ...old,
                              [line.id]: event.target.value,
                            }))
                          }
                        />
                      </label>
                    );
                  })}
                  {view === "arrival" ? (
                    <>
                      <button
                        className="production-transfer-quiet"
                        type="button"
                        onClick={() => setScan(true)}
                      >
                        Verify arrived barcode · {verified.length} scanned ›
                      </button>
                      <p className="production-caption">
                        Scan each individually tracked piece before
                        confirmation. Enter actual arrived quantities for
                        lot-tracked material. Outstanding stock stays in
                        transit.
                      </p>
                      <button
                        className="production-transfer-quiet"
                        type="button"
                        onClick={() => {
                          setArrivals({});
                          setReason("");
                          setNote("");
                          setView("discrepancy");
                        }}
                      >
                        Report discrepancy ›
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="production-transfer-field">
                        <span>Reason</span>
                        <input
                          aria-label="Discrepancy reason"
                          value={reason}
                          maxLength={1500}
                          onChange={(event) => setReason(event.target.value)}
                        />
                      </label>
                      <p className="production-caption">
                        Add the actual reason. Unreceived goods stay in transit
                        and are not written off.
                      </p>
                      <button
                        className="production-transfer-quiet"
                        type="button"
                        onClick={() => setAddNote((value) => !value)}
                      >
                        Add photo or note ›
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
                              Photos and notes remain linked to the original
                              transfer.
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
                              localStorage.setItem(
                                evidenceCache,
                                JSON.stringify(ids),
                              );
                              setEvidence(ids);
                            }}
                          />
                        </>
                      ) : null}
                    </>
                  )}
                </>
              ) : (
                <>
                  {callout(
                    resultAction === "discrepancy" && view === "result"
                      ? "Discrepancy recorded · unresolved goods remain in transit"
                      : document.status === "arrived"
                        ? `Received · ${quantities(document)} now at ${place(document.to)}`
                        : "In transit · unreceived goods are unavailable at both locations",
                  )}
                  <p className="production-caption">
                    {document.status === "arrived"
                      ? "Original barcodes retained. Completed transfer recorded in More."
                      : "Only confirmed arrivals become available at the destination. No automatic write-off or extra stock is created."}
                  </p>
                  {document.discrepancies?.map((entry) => (
                    <section
                      className="production-transfer-context"
                      key={entry.id}
                    >
                      <strong>Discrepancy · {entry.at.slice(0, 10)}</strong>
                      <p>{entry.reason}</p>
                      {entry.attachmentIds?.map((id, index) => (
                        <a
                          key={id}
                          href={`/api/production/transfers/media?${new URLSearchParams({ entity, transfer: document.id, id })}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open original discrepancy photo {index + 1}
                        </a>
                      ))}
                      <small>Recorded by {entry.actor}</small>
                    </section>
                  ))}
                  {view === "detail" && document.status === "in_transit" ? (
                    <button
                      type="button"
                      className="production-transfer-quiet"
                      disabled={!canMove}
                      onClick={() => {
                        setArrivals({});
                        setReason("");
                        setNote("");
                        setView("discrepancy");
                      }}
                    >
                      Report discrepancy ›
                    </button>
                  ) : null}
                  {view === "detail" ? (
                    <button
                      type="button"
                      className="production-transfer-quiet"
                      onClick={() => setShowHistory(true)}
                    >
                      Source movement history ›
                    </button>
                  ) : null}
                </>
              )}
            </>
          )}
          {picker !== null ? (
            <TransferStockPicker
              entity={entity}
              from={document.from}
              product={picker || undefined}
              initial={
                picker
                  ? selected.filter((row) => row.stock.product_id === picker)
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
