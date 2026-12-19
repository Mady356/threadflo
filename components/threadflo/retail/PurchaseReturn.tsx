"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Barcode } from "lucide-react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { captureJSON } from "@/lib/smart-capture/client";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import {
  purchaseReturnValue,
  type PurchaseCreditBasis,
} from "@/lib/threadflo/purchase-return-basis";
import {
  Button,
  IconButton,
  SearchInput,
  TaskHeader,
  Sheet,
  ActionLink,
  NavigationAction,
  EditableField,
  InlineAddAction,
  money,
  taxMoney,
} from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { ModuleNavigation } from "../ModuleNavigation";
import "./purchase-receiving.css";
import "./purchase-return.css";
import "./purchase-return-composer.css";
import { AmountCorrection } from "./AmountCorrection";
import { SupplierCreditNote, SupplierCreditNoteView } from "./SupplierCreditNote";
import { PurchaseReturnPiecePicker, type ReturnPiece } from "./PurchaseReturnPiecePicker";
import { PurchaseReturnReason } from "./PurchaseReturnReason";
import { PurchaseLinkedShare } from "./PurchaseLinkedShare";

const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
type Location = { id: string; name: string };
type Item = {
  id: string;
  sourceLine: string;
  productId: string;
  name: string;
  code: string;
  supplierCode: string;
  photo?: string;
  colour: string;
  size: string;
  unit: string;
  quantity: number;
  returned: number;
  basis: PurchaseCreditBasis;
  availability: { locationId: string; quantity: number }[];
  identified?: number;
};
type Plan = {
  purchaseId: string;
  entity: string;
  supplierId: string;
  supplier: string;
  invoice: string;
  reference?: string;
  date: string;
  total: number;
  financialVersion?: string;
  sourceUrl?: string;
  items: Item[];
  locations: Location[];
};
type Allocation = { id: string; location: string; quantity: number; eligibleAtEdit?: number; pieces?: ReturnPiece[] };
type ReturnValue = ReturnType<typeof purchaseReturnValue>;
type ReturnLine = {
  itemId: string;
  sourceLine: string;
  productId: string;
  colour: string;
  size: string;
  location: string;
  quantity: number;
  credit: number;
  operationId: string;
  unitIds?: string[];
  value: ReturnValue;
  note?: string;
};
type Intent = {
  version: 3;
  id: string;
  purchaseId: string;
  date: string;
  reason: string;
  basisVersion?: string;
  lines: ReturnLine[];
};
const dateLabel = (value: string) =>
  new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
const rounded = (value: number) => Math.round(value * 1000) / 1000;
const returnQuantity = (value: number, unit: string) =>
  `${rounded(value)} ${value === 1 && unit === "pcs" ? "pc" : unit}`;
const selectionQuantity = (quantity: string) => quantity.replace(/\bpc(s?)\b/g, "piece$1");
const returnMoney = (value: number) =>
  Math.round(value * 100) % 100 === 0 ? money(value) : taxMoney(value);

export function PurchaseReturn() {
  const params = useSearchParams();
  return params.get("mode") === "correction" ? (
    <AmountCorrection
      purchaseId={params.get("purchase") || ""}
      recordId={params.get("event") || undefined}
    />
  ) : (
    <PurchaseReturnFlow />
  );
}
function PurchaseReturnFlow() {
  const router = useRouter(),
    params = useSearchParams(),
    workspace = useWorkspaceBootstrap(),
    purchase = params.get("purchase") || "",
    eventId = params.get("event") || "";
  const [plan, setPlan] = useState<Plan | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0),
    [mode, setMode] = useState<"choose" | "return" | "review" | "recorded">(
      params.get("mode") === "return" ? "return" : "choose",
    );
  const [allocations, setAllocations] = useState<Record<string, Allocation[]>>(
      {},
    ),
    [notes, setNotes] = useState<Record<string, string>>({}),
    [noteItem, setNoteItem] = useState<string | null>(null),
    [noteDraft, setNoteDraft] = useState(""),
    [reason, setReason] = useState("Incorrect goods"),
    [search, setSearch] = useState(""),
    [scan, setScan] = useState(false),
    [pieceSelection, setPieceSelection] = useState(false),
    [showChoices, setShowChoices] = useState(false),
    [searching, setSearching] = useState(false),
    [editingItem, setEditingItem] = useState<string | null>(null),
    [scanMatch, setScanMatch] = useState<Item | null>(null),
    [reasonOpen, setReasonOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [intent, setIntent] = useState<Intent | null>(null),
    [result, setResult] = useState<any>(null),
    [pendingModule, setPendingModule] = useState<string | null>(null);
  const [legacy, setLegacy] = useState<any>(null),
    [creditOpen, setCreditOpen] = useState(false),
    [creditView, setCreditView] = useState(false),
    [shareOpen, setShareOpen] = useState(false),
    [linked, setLinked] = useState<any>(null),
    [accounting, setAccounting] = useState("Checking status…");
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    content.current?.scrollTo({ top: 0 });
  }, [mode]);
  const lock = useRef(false),
    scope = workspace.data
      ? `${workspace.data.business.id}:${workspace.data.user.id}:${workspace.data.activeEntityId}`
      : "",
    cache = `threadflo:purchase-return:v1:${scope}`;
  const draftKey = `${cache}:draft:${purchase}`,
    [draftLoaded, setDraftLoaded] = useState("");
  useEffect(() => {
    if (!scope || eventId) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) || "null");
      if (
        saved?.purchase === purchase &&
        saved.allocations &&
        typeof saved.allocations === "object" &&
        !Array.isArray(saved.allocations)
      ) {
        setAllocations(saved.allocations);
        setNotes(saved.notes || {});
        setReason(saved.reason || "Incorrect goods");
      }
    } catch {
      setError(
        "Return draft could not be restored. Review quantities before continuing.",
      );
    }
    setDraftLoaded(draftKey);
  }, [scope, eventId, purchase, draftKey]);
  useEffect(() => {
    if (
      draftLoaded !== draftKey ||
      !scope ||
      eventId ||
      intent ||
      mode === "recorded"
    )
      return;
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ purchase, allocations, notes, reason }),
      );
    } catch {
      setError(
        "Return draft storage is unavailable. Keep this screen open until the return is recorded.",
      );
    }
  }, [
    draftLoaded,
    draftKey,
    scope,
    eventId,
    intent,
    mode,
    purchase,
    allocations,
    notes,
    reason,
  ]);
  useEffect(() => {
    if (!scope) return;
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (
        saved?.intent?.version === 3 &&
        saved.intent.purchaseId === purchase
      ) {
        setIntent(saved.intent);
        setPlan(saved.plan);
        setReason(saved.intent.reason);
        setMode("review");
      } else if (saved?.intent?.version === 3 && saved.intent.purchaseId) {
        router.replace(
          `/purchase/purchase-returns?mode=return&purchase=${encodeURIComponent(saved.intent.purchaseId)}`,
        );
        setError(
          "Resuming the earlier unconfirmed return. Its request must be resolved before another return.",
        );
      } else if (saved?.purchaseId) {
        setLegacy(saved);
        setError(
          "An earlier return request is retained. Check its recorded status before starting another return.",
        );
      }
    } catch {
      setError("Return recovery storage is unavailable. Keep browser data.");
    }
  }, [scope, cache, purchase, router]);
  useEffect(() => {
    if (!purchase) {
      router.replace("/purchase?return=1");
      return;
    }
    if (!scope || eventId) return;
    const controller = new AbortController();
    setLoading(true);
    void fetch(
      `/api/purchase-invoices/reversal?id=${encodeURIComponent(purchase)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not load the original purchase.");
        if (body.entity !== workspace.data!.activeEntityId)
          throw Error("Choose a purchase from the current store.");
        setPlan((current) => (intent ? current : body));
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [purchase, scope, retry, router, workspace.data, intent, eventId]);
  useEffect(() => {
    const id = eventId || result?.id;
    if (!id || !scope) return;
    const controller = new AbortController();
    void fetch(
      `/api/purchase-invoices/return-batch?id=${encodeURIComponent(id)}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        if (body.purchase_id !== purchase)
          throw Error("Return does not belong to this original purchase.");
        if (eventId && body.display) {
          setPlan(body.display.plan);
          setIntent(body.display.intent);
          setMode("recorded");
        }
        setLinked(body.creditNote);
        setAccounting(body.accounting);
        setLoading(false);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setError(failure.message);
          setAccounting("Status unavailable");
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [eventId, result?.id, scope, purchase, retry]);
  function edit(item: Item, rows: Allocation[]) {
    if (intent || busy) return;
    setAllocations((current) => ({ ...current, [item.id]: rows.map(row => ({...row, eligibleAtEdit:item.quantity})) }));
    setError("");
  }
  function select(item: Item) {
    setEditingItem(item.id);
    setShowChoices(false);
    setSearching(false);
    setSearch("");
    edit(item, [
      {
        id: crypto.randomUUID(),
        location: item.availability[0]?.locationId || "",
        quantity: Math.min(1, item.quantity),
      },
    ]);
  }
  function applyPieces(pieces: ReturnPiece[]) {
    if (!plan || busy || intent) return;
    const next: Record<string, Allocation[]> = {};
    for (const [key, rows] of Object.entries(allocations)) {
      const manual = rows.filter(row => !row.pieces);
      if (manual.length) next[key] = [...manual];
    }
    for (const piece of pieces) {
      const key = JSON.stringify([piece.sourceLine, piece.colour, piece.size]);
      const item = plan.items.find(value => value.id === key);
      if (!item || !item.availability.some(row => row.locationId === piece.locationId)) {
        setPieceSelection(false);
        setError("The original pieces changed. Refresh availability and review the return.");
        return;
      }
      const rows = next[key] ||= [];
      let allocation = rows.find(row => row.location === piece.locationId);
      if (!allocation?.pieces) {
        const index = allocation ? rows.indexOf(allocation) : rows.length;
        allocation = { id: crypto.randomUUID(), location: piece.locationId, quantity: 0, pieces: [], eligibleAtEdit: item.quantity };
        rows[index] = allocation;
      }
      allocation.pieces!.push(piece);
      allocation.quantity = allocation.pieces!.length;
    }
    setAllocations(next);
    setEditingItem(null);
    setShowChoices(false);
    setSearching(false);
    setSearch("");
    setError("");
    setPieceSelection(false);
  }
  function selectedLines(): ReturnLine[] {
    if (intent) return intent.lines;
    if (!plan) return [];
    const cursor = new Map<string, number>();
    return plan.items.flatMap((item) =>
      (allocations[item.id] || [])
        .filter((row) => row.quantity > 0)
        .map((row) => {
          const previous = cursor.get(item.sourceLine) ?? item.returned,
            value = purchaseReturnValue(item.basis, previous, row.quantity);
          cursor.set(item.sourceLine, previous + row.quantity);
          return {
            itemId: item.id,
            sourceLine: item.sourceLine,
            productId: item.productId,
            colour: item.colour,
            size: item.size,
            location: row.location,
            quantity: row.quantity,
            credit: value.total,
            operationId: row.id,
            ...(row.pieces ? { unitIds: row.pieces.map(piece => piece.id).sort() } : {}),
            value,
            note: notes[item.id] || "",
          };
        }),
    );
  }
  const unavailableIds = plan && !intent ? Object.keys(allocations).filter(id =>
    allocations[id]?.some(row => row.quantity > 0) && !plan.items.some(item => item.id === id)
  ) : [];
  function validate() {
    if (!plan) return "Wait for the original purchase.";
    if (unavailableIds.length) return "Selected goods are no longer available. Update the selection.";
    let positive = false;
    const sourceTotals = new Map<string, number>();
    for (const item of plan.items) {
      const rows = allocations[item.id] || [],
        total = rounded(rows.reduce((sum, row) => sum + row.quantity, 0));
      if (total > 0) positive = true;
      if (total > item.quantity && rows.length && rows.every(row => Number.isFinite(row.eligibleAtEdit) && total <= row.eligibleAtEdit!)) {
        const difference = rounded(total - item.quantity);
        return difference === 1 && ["pc","pcs","piece","pieces"].includes(item.unit.toLowerCase())
          ? "One selected piece is no longer available. Update the selection."
          : `${item.name}: ${difference} ${item.unit} no longer available. Update the selection.`;
      }
      if (!Number.isFinite(total) || total < 0 || total > item.quantity)
        return `${item.name}: return cannot exceed ${item.quantity} eligible ${item.unit}.`;
      const locs = new Set<string>();
      for (const row of rows) {
        const eligible =
          item.availability.find(
            (location) => location.locationId === row.location,
          )?.quantity || 0;
        if (
          !row.location ||
          locs.has(row.location) ||
          !Number.isFinite(row.quantity) ||
          row.quantity < 0 ||
          row.quantity > eligible ||
          row.quantity !== rounded(row.quantity) ||
          (["pc", "pcs", "piece", "pieces", "set", "sets"].includes(
            item.unit.toLowerCase(),
          ) &&
            !Number.isInteger(row.quantity))
        )
          return `${item.name}: review eligible quantities at each original location.`;
        locs.add(row.location);
      }
      sourceTotals.set(
        item.sourceLine,
        (sourceTotals.get(item.sourceLine) || 0) + total,
      );
      if (
        (sourceTotals.get(item.sourceLine) || 0) + item.returned >
        item.basis.quantity
      )
        return `${item.name}: return exceeds the original outstanding quantity.`;
    }
    return positive ? "" : "Add an eligible item before reviewing the return.";
  }
  function review() {
    const issue = intent ? "" : validate();
    if (issue) {
      setError(issue);
      return;
    }
    setError("");
    setMode("review");
  }
  async function record() {
    if (lock.current || !plan || !scope) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const issue = intent ? "" : validate();
      if (issue) throw Error(issue);
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained?.intent?.id && retained.intent.id !== intent?.id)
        throw Error(
          "Another original return request is retained. Reload to resolve it before confirming another return.",
        );
      const request = intent || {
        version: 3 as const,
        id: crypto.randomUUID(),
        purchaseId: plan.purchaseId,
        basisVersion: plan.financialVersion,
        date: accountingToday(),
        reason,
        lines: selectedLines(),
      };
      localStorage.setItem(cache, JSON.stringify({ intent: request, plan }));
      setIntent(request);
      const saved = await captureJSON(
        "/api/purchase-invoices/return-batch",
        request,
        30000,
      );
      if (saved.id !== request.id || saved.purchaseId !== plan.purchaseId)
        throw Error(
          "Return acknowledgment is missing. Retry the retained request.",
        );
      setResult(saved);
      localStorage.removeItem(cache);
      sessionStorage.removeItem(draftKey);
      setMode("recorded");
      router.replace(
        `/purchase/purchase-returns?purchase=${purchase}&event=${request.id}&view=document`,
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not confirm the return.",
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function resolve() {
    if (!intent || busy) return;
    setBusy(true);
    try {
      const current = await captureJSON(
        "/api/purchase-invoices/return-batch",
        { action: "resolve", id: intent.id, purchaseId: purchase },
        30000,
      );
      if (current.status === "committed") {
        setResult(current.response);
        setMode("recorded");
        router.replace(`/purchase/purchase-returns?purchase=${purchase}&event=${intent.id}&view=document`);
        localStorage.removeItem(cache);
        sessionStorage.removeItem(draftKey);
        setError("");
      } else if (current.status === "not_committed") {
        const rows: Record<string, Allocation[]> = {};
        const restoredNotes: Record<string, string> = {};
        for (const line of intent.lines) {
          if (line.note) restoredNotes[line.itemId] = line.note;
          (rows[line.itemId] ||= []).push({
            id: crypto.randomUUID(),
            location: line.location,
            quantity: line.quantity,
          });
        }
        localStorage.removeItem(cache);
        setIntent(null);
        setAllocations(rows);
        setNotes(restoredNotes);
        setMode("return");
        setRetry((value) => value + 1);
        setError(
          "The saved request did not commit and has been fenced off. Review current availability before confirming a new return.",
        );
      } else
        throw Error(
          "Return status remains uncertain. Keep the original request.",
        );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const lines = (() => {
      try {
        return selectedLines();
      } catch {
        return [];
      }
    })(),
    total = lines.reduce((sum, line) => sum + line.credit, 0),
    quantity = intent
      ? intent.lines.reduce((sum, line) => sum + line.quantity, 0)
      : Object.values(allocations)
          .flat()
          .reduce((sum, line) => sum + line.quantity, 0),
    validationIssue = !intent && quantity > 0 ? validate() : "",
    recorded = mode === "recorded";
  const selectedItems = (plan?.items || []).filter((item) =>
      intent
        ? intent.lines.some((line) => line.itemId === item.id && line.quantity > 0)
        : (allocations[item.id] || []).some((row) => row.quantity > 0),
    ),
    selectedUnitTotals = selectedItems.reduce<Record<string, number>>((totals, item) => {
      const count = intent
        ? intent.lines.filter((line) => line.itemId === item.id).reduce((sum, line) => sum + line.quantity, 0)
        : (allocations[item.id] || []).reduce((sum, row) => sum + row.quantity, 0),
        unit = item.unit || "units";
      totals[unit] = (totals[unit] || 0) + count;
      return totals;
    }, {}),
    selectedUnitSummary = Object.entries(selectedUnitTotals)
      .map(([unit, count]) => returnQuantity(count, unit))
      .join(" / "),
    selectedLabel = selectionQuantity(selectedUnitSummary || (unavailableIds.length ? "Unavailable goods" : "0 pieces")) + " selected";
  const singleItem = selectedItems.length === 1 ? selectedItems[0] : undefined;
  const singleAllocation = singleItem && allocations[singleItem.id]?.length === 1 ? allocations[singleItem.id][0] : undefined;
  const compactPieces = Boolean(singleItem && (singleAllocation?.pieces?.length || 0) > 1 && !notes[singleItem.id] && !validationIssue && !searching);
  const availableChoices = showChoices || Boolean(search.trim());
  const showDocument = recorded && params.get("view") === "document" && Boolean(eventId || result?.id);
  const notedItem = plan?.items.find(item => item.id === noteItem);
  const context = plan
    ? `${plan.invoice} · ${mode === "review" ? "original invoice stays unchanged" : plan.supplier}`
    : "Original purchase";
  async function recoverLegacy() {
    if (!legacy || !plan || busy) return;
    setBusy(true);
    setError("");
    try {
      if (legacy.purchaseId !== plan.purchaseId)
        throw Error(
          "Open the original retained purchase before recovering its return.",
        );
      for (const line of legacy.lines) {
        const result = await captureJSON(
          "/api/operational/mutate",
          {
            operation: "purchase_return",
            idempotencyKey: `purchase-return:${legacy.id}:${line.operationId}`,
            payload: {
              purchase_entry_id: legacy.purchaseId,
              company_entity_id: plan.entity,
              supplier_id: plan.supplierId,
              product_id: line.productId,
              location_id: line.location,
              quantity: line.quantity,
              total_amount: line.credit,
              reason: legacy.reason + (legacy.note ? ` · ${legacy.note}` : ""),
              accounting_date: legacy.date,
            },
          },
          30000,
        );
        if (result.ok !== true)
          throw Error(
            "Earlier return status remains unconfirmed. Keep and retry its original request.",
          );
      }
      localStorage.removeItem(cache);
      setLegacy(null);
      router.replace(`/r/${plan.purchaseId}?history=1`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (legacy)
    return (
      <section className="purchase-return-workspace">
        <TaskHeader
          title="Confirm return?"
          context="Earlier saved return · original operation retained"
          onBack={() => router.push("/purchase")}
          backDisabled={busy}
        />
        <div className="purchase-return-content purchase-return-focused">
          <p role="status">
            This request predates atomic returns. Recovery checks each original
            operation identity; previously recorded groups are never submitted
            as new returns.
          </p>
          {error ? <p role="alert">{error}</p> : null}
          {legacy.purchaseId !== purchase ? (
            <ActionLink
              href={`/purchase/purchase-returns?purchase=${encodeURIComponent(legacy.purchaseId)}&mode=return`}
            >
              Open original retained purchase
            </ActionLink>
          ) : null}
        </div>
        <PrimaryActionBar flow>
          <Button
            variant="primary"
            loading={busy}
            disabled={!plan || legacy.purchaseId !== plan.purchaseId}
            onClick={() => void recoverLegacy()}
          >
            Check / retry earlier return
          </Button>
        </PrimaryActionBar>
      </section>
    );
  return (
    <section
      className={`purchase-return-workspace${mode === "return" && validationIssue ? " purchase-return-invalid" : ""}`}
      data-figma-node={
        mode === "choose"
          ? "2387:9266"
          : mode === "return"
            ? validationIssue ? "2873:92232" : "2387:9277"
            : mode === "review"
              ? "2387:9714"
              : "2387:9810"
      }
    >
      <TaskHeader
        title={
          mode === "choose"
            ? "Return or adjust"
            : mode === "return"
              ? "Return goods"
              : mode === "review"
                ? "Review return"
                : "Purchase return recorded"
        }
        context={mode === "return" && searching ? `${plan?.invoice || "Purchase"} · original purchase` : mode === "review" || mode === "return" ? undefined : context}
        onBack={() => {
          if (busy) return;
          if (mode === "review") setMode("return");
          else if (mode === "return" && searching) { setSearching(false); setSearch(""); }
          else router.push("/purchase");
        }}
        backLabel={searching ? "Back to return" : "Back to Purchase"}
        backDisabled={busy}
      />
      <div
        ref={content}
        data-searching={mode === "return" && searching || undefined}
        data-compact-pieces={mode === "return" && compactPieces || undefined}
        className={`purchase-return-content ${mode === "return" ? "purchase-return-composer" : ""} ${mode === "choose" || mode === "review" ? "purchase-return-focused" : ""}`}
      >
        {error ? (
          <p role="alert">
            {error}
            {loading ? null : (
              <Button
                variant="navigation"
                onClick={() => setRetry((value) => value + 1)}
              >
                Retry loading
              </Button>
            )}
          </p>
        ) : null}
        {error && intent && mode === "review" ? (
          <Button
            variant="navigation"
            disabled={busy}
            onClick={() => void resolve()}
          >
            Check original return state
          </Button>
        ) : null}
        {loading && !plan ? (
          <p role="status">Loading original purchase…</p>
        ) : null}
        {plan && mode === "choose" ? (
          <>
            <section className="purchase-return-summary">
              <strong>Return goods</strong>
              <Button variant="primary" onClick={() => setMode("return")}>
                Choose items &amp; quantities
              </Button>
            </section>
            <section className="purchase-return-summary">
              <strong>Correct an amount</strong>
              <ActionLink
                href={`/purchase/purchase-returns?purchase=${encodeURIComponent(purchase)}&mode=correction`}
              >
                Correct a rate or charge
              </ActionLink>
            </section>
          </>
        ) : null}
        {plan && mode === "return" ? (
          <>
            {!searching && <button type="button" className="purchase-return-original" aria-label="Change original purchase" disabled={Boolean(intent)} onClick={() => router.push("/purchase?return=1")}>
              <strong>{plan.supplier}</strong><small>{[...new Set([plan.invoice, plan.reference].filter(Boolean))].join(" · ")}</small>
            </button>}
            <div onFocusCapture={event => { if (event.target instanceof HTMLInputElement) { setSearching(true); setShowChoices(false); } }}>
            <SearchInput placeholder={searching ? "Search or scan to add return item" : "Search or scan pieces"} value={search} onChange={setSearch} onScan={() => { setScanMatch(null); setScan(true); }} />
            </div>
            {!searching && <InlineAddAction disabled={Boolean(intent) || !plan.items.length} aria-expanded={availableChoices} onClick={() => { setSearch(""); setShowChoices(!availableChoices); }}>+ Add items</InlineAddAction>}
            {availableChoices && plan.items.some(item => (item.identified || 0) > 0) && <Button variant="navigation" disabled={Boolean(intent) || busy} onClick={() => setPieceSelection(true)}>Select pieces</Button>}
            {plan.items
              .filter(item => (!searching && allocations[item.id]?.length) || (availableChoices && [item.name, item.code, item.supplierCode, item.colour, item.size].join(" ").toLowerCase().includes(search.trim().toLowerCase())))
              .sort((a, b) => Number(Boolean(allocations[b.id]?.length)) - Number(Boolean(allocations[a.id]?.length)))
              .map((item) => {
                const rows = allocations[item.id],
                  received =
                    rows?.reduce((sum, row) => sum + row.quantity, 0) || 0;
                return rows?.length ? (
                  <article className="purchase-receipt-card purchase-return-selected" key={item.id} aria-label={item.name}>
                    {compactPieces ? <>
                      <small>Selected pieces</small>
                      <NavigationAction aria-label="Edit selected pieces" disabled={Boolean(intent)} onClick={() => setPieceSelection(true)}>
                        <span><strong>{[item.supplierCode || item.code || item.name, item.size && "Size " + item.size].filter(Boolean).join(" · ")}</strong>
                        <small>{selectionQuantity(returnQuantity(received,item.unit))} · {plan.locations.find(place => place.id === rows[0].location)?.name || "Location unavailable"}</small></span>
                      </NavigationAction>
                    </> : <>
                    <header>
                      {item.photo && <img src={item.photo} alt="" />}
                      <div><strong>{item.supplierCode || item.code || item.name}</strong><small>{[item.colour, item.size && "Size " + item.size].filter(Boolean).join(" · ") || item.name}</small></div>
                      <IconButton label="Remove" icon="minus" disabled={Boolean(intent)} onClick={() => { edit(item, []); if (editingItem === item.id) setEditingItem(null); }} />
                    </header>
                    <small>{rows.map(row => (plan.locations.find(loc => loc.id === row.location)?.name || "Location unavailable") + " · " + returnQuantity(row.quantity, item.unit)).join(" · ")}</small>
                    {notes[item.id] && <p className="purchase-return-saved-note">{notes[item.id]}</p>}
                    <NavigationAction aria-label={rows.some(row => row.pieces) ? "Edit selected pieces" : "Edit " + item.name + " return quantity"} disabled={Boolean(intent)} onClick={() => {
                      if (rows.some(row => row.pieces)) setPieceSelection(true);
                      else setEditingItem(editingItem === item.id ? null : item.id);
                    }}>
                      <span>{selectionQuantity(returnQuantity(received, item.unit))} selected</span><small>Edit</small>
                    </NavigationAction>
                    </>}
                    {editingItem === item.id && <section className="purchase-return-quantity-editor" aria-label={item.name + " return allocation"}>
                    <div className="purchase-receipt-top">
                      <div>
                        <strong>{item.name}</strong>
                        <small>
                          {[
                            item.colour,
                            item.size,
                            item.supplierCode || item.code,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                      <label className="purchase-received-field">
                        <span>Return</span>
                        <input
                          aria-label={`Return ${item.name} ${item.colour} ${item.size}`.trim()}
                          type="number"
                          min="0"
                          step="any"
                          disabled={Boolean(intent) || rows.length > 1 || Boolean(rows[0]?.pieces)}
                          value={received}
                          onChange={(event) =>
                            edit(
                              item,
                              rows.map((row, index) =>
                                index
                                  ? row
                                  : {
                                      ...row,
                                      quantity: Number(event.target.value),
                                    },
                              ),
                            )
                          }
                        />
                      </label>
                    </div>
                    <div className="purchase-receipt-invoiced">
                      <span>Eligible</span>
                      <b>
                        {item.quantity} {item.unit}
                      </b>
                    </div>
                    <div className="purchase-receipt-locations">
                      {rows.map((row, index) => (
                        <div className="purchase-location-row" key={row.id}>
                          <img
                            src="/approved/icons/location-pin.svg"
                            width="18"
                            height="18"
                            alt=""
                          />
                          <select
                            aria-label={`${item.name} return location ${index + 1}`}
                            disabled={Boolean(intent) || Boolean(row.pieces)}
                            value={row.location}
                            onChange={(event) =>
                              edit(
                                item,
                                rows.map((value) =>
                                  value.id === row.id
                                    ? { ...value, location: event.target.value }
                                    : value,
                                ),
                              )
                            }
                          >
                            {item.availability
                              .filter((location) => location.quantity > 0)
                              .map((location) => (
                                <option
                                  key={location.locationId}
                                  value={location.locationId}
                                >
                                  {plan.locations.find(
                                    (value) => value.id === location.locationId,
                                  )?.name || "Original location"}
                                </option>
                              ))}
                          </select>
                          <input
                            aria-label={`${item.name} return allocation ${index + 1}`}
                            type="number"
                            min="0"
                            step="any"
                            disabled={Boolean(intent) || rows.length === 1 || Boolean(row.pieces)}
                            value={row.quantity}
                            onChange={(event) =>
                              edit(
                                item,
                                rows.map((value) =>
                                  value.id === row.id
                                    ? {
                                        ...value,
                                        quantity: Number(event.target.value),
                                      }
                                    : value,
                                ),
                              )
                            }
                          />
                          {index > 0 ? (
                            <IconButton
                              icon="return-close"
                              label={`Remove ${item.name} return location ${index + 1}`}
                              disabled={Boolean(intent)}
                              onClick={() =>
                                edit(
                                  item,
                                  rows.filter((value) => value.id !== row.id),
                                )
                              }
                            />
                          ) : null}
                        </div>
                      ))}
                      <InlineAddAction
                        disabled={
                          Boolean(intent) ||
                          rows.length >= item.availability.length
                        }
                        onClick={() => {
                          const location = item.availability.find(
                            (value) =>
                              !rows.some(
                                (row) => row.location === value.locationId,
                              ),
                          );
                          if (location)
                            edit(item, [
                              ...rows,
                              {
                                id: crypto.randomUUID(),
                                location: location.locationId,
                                quantity: 0,
                              },
                            ]);
                        }}
                      >
                        <img
                          src="/approved/icons/add-location.svg"
                          width="18"
                          height="18"
                          alt=""
                        />
                        Add location
                      </InlineAddAction>
                    </div>
                    <Button variant="navigation" onClick={() => setEditingItem(null)}>Done</Button>
                    </section>}
                    {rows.some(row => row.pieces) && <details className="purchase-exact-allocation"><summary>Piece details</summary>
                      <small>{rows.flatMap(row => row.pieces || []).map(piece => piece.barcode).join(" · ")}</small>
                      <Button variant="navigation" disabled={Boolean(intent)} onClick={() => { edit(item, rows.map(({ pieces, ...row }) => row)); setEditingItem(item.id); }}>Use quantities instead</Button>
                    </details>}
                    <div className="purchase-return-item-actions">
                      <Button
                        variant="navigation"
                        disabled={Boolean(intent)}
                        onClick={() => {
                          setNoteDraft(notes[item.id] || "");
                          setNoteItem(item.id);
                        }}
                      >
                        {notes[item.id] ? "Edit note" : "+ Add note"}
                      </Button>
                    </div>
                  </article>
                ) : (
                  <section className="purchase-return-source purchase-return-unselected" key={item.id}>
                    <div>
                      <span>
                        {item.name} ·{" "}
                        {[item.colour, item.size].filter(Boolean).join(" / ")}
                      </span>
                      <Button
                        variant="navigation"
                        disabled={Boolean(intent)}
                        onClick={() => select(item)}
                      >
                        + Add
                      </Button>
                    </div>
                    <small>
                      {item.supplierCode || item.code} · {item.quantity}{" "}
                      {item.unit} eligible in {plan.reference || plan.invoice}
                    </small>
                  </section>
                );
              })}
            {!plan.items.length ? (
              <p>
                No verified eligible items remain on this purchase. Unreceived,
                sold, held or already returned pieces cannot be returned.
              </p>
            ) : null}
            {!searching && !selectedItems.length && plan.items.length > 0 && !availableChoices && !unavailableIds.length && <small>Scan or add pieces to return.</small>}
            {search.trim() && !plan.items.some(item => [item.name, item.code, item.supplierCode, item.colour, item.size].join(" ").toLowerCase().includes(search.trim().toLowerCase())) && <small role="status">No matching items on this purchase.</small>}
            {validationIssue ? <p role="alert">{validationIssue}</p> : null}
            {unavailableIds.length > 0 && <Button disabled={busy || Boolean(intent)} onClick={() => {
              setAllocations(current => Object.fromEntries(Object.entries(current).filter(([id]) => !unavailableIds.includes(id))));
            }}>Remove unavailable selection</Button>}
            {!searching && <button type="button" className="purchase-return-reason" aria-label="Return reason" disabled={Boolean(intent)} onClick={() => setReasonOpen(true)}>
              <span>Reason</span>
              <strong>{reason}</strong>
            </button>}
            {compactPieces && <>
              <small>Selected pieces determine quantity and source location.</small>
              <div className="purchase-return-review-total"><span>{selectedLabel}</span><strong>{returnMoney(total)}</strong></div>
            </>}

          </>
        ) : null}
        {plan && mode === "review" && (
          <section className="purchase-return-review-v3">
            <header><strong>{plan.supplier}</strong><small>{[...new Set([plan.invoice,plan.reference].filter(Boolean))].join(" · ")}</small></header>
            {selectedItems.map(item => {
              const parts=lines.filter(line => line.itemId === item.id);
              const base=parts.reduce((sum,line)=>sum+line.value.base,0);
              const count=parts.reduce((sum,line)=>sum+line.quantity,0);
              return <section className="purchase-return-review-item" key={item.id}>
                <div><span>{item.supplierCode || item.code || item.name}</span><span>{returnMoney(base)}</span></div>
                <small>{[item.colour,item.size && "Size " + item.size,selectionQuantity(returnQuantity(count,item.unit))].filter(Boolean).join(" · ")}</small>
                {parts.map(part=><small className="purchase-review-source-location" key={part.operationId}>{plan.locations.find(loc=>loc.id===part.location)?.name || "Location unavailable"} · {selectionQuantity(returnQuantity(part.quantity,item.unit))}</small>)}
                {parts.find(part=>part.note)?.note && <small>{parts.find(part=>part.note)?.note}</small>}
              </section>;
            })}
            <div className="purchase-review-reason"><small>Reason</small><span>{intent?.reason || reason}</span></div>
            {([["base","Base value"],["cgst","CGST"],["sgst","SGST"],["igst","IGST"],["other","Original rounding / adjustments"]] as const).map(([key,label])=>{
              const amount=lines.reduce((sum,line)=>sum+line.value[key],0);
              return (key==="base" || Math.abs(amount)>0.001) && <div className="purchase-financial-row" key={key}><span>{label}</span><span>{returnMoney(amount)}</span></div>;
            })}
            <p>{selectionQuantity(selectedUnitSummary)} will leave stock on confirmation.</p>
          </section>
        )}
        {plan && recorded ? (
          <>
            <section className="purchase-return-summary">
              <strong>{plan.supplier}</strong>
              <small>{dateLabel(intent?.date || accountingToday())} · original {plan.invoice}</small>
              {[...new Set(lines.map((line) => line.itemId))].map((itemId) => {
                const item = plan.items.find((row) => row.id === itemId),
                  parts = lines.filter((line) => line.itemId === itemId),
                  count = parts.reduce((sum, line) => sum + line.quantity, 0);
                return (
                  <div key={itemId}>
                    <div className="purchase-financial-row">
                      <span>{[item?.name, [item?.colour, item?.size].filter(Boolean).join(" / ")].filter(Boolean).join(" · ")}</span>
                      <span>{returnQuantity(count, item?.unit || "pcs")}</span>
                    </div>
                    <small>{parts.map(line => `${plan.locations.find(location => location.id===line.location)?.name || "Location unavailable"} ${line.quantity}`).join(" · ")}</small>
                    {parts.find((line) => line.note)?.note ? (
                      <><br /><small>{parts.find((line) => line.note)?.note}</small></>
                    ) : null}
                  </div>
                );
              })}
              <div className="purchase-financial-row"><span>Original invoice</span><span>{returnMoney(plan.total)}</span></div>
              <div className="purchase-financial-row"><span>Return value</span><span>{returnMoney(total)}</span></div>
              <div className="purchase-financial-row"><span>Original purchase</span><span>{plan.reference || plan.invoice}</span></div>
            </section>
                <div className="purchase-financial-row">
                  <span>Accounting</span>
                  <span>
                    {result?.returns?.every((row: any) => row.accountingBlocked)
                      ? "Not exported · demo"
                      : accounting}
                  </span>
                </div>
                <NavigationAction
                  onClick={() =>
                    linked ? setCreditView(true) : setCreditOpen(true)
                  }
                >
                  <span>Supplier credit note</span>
                  <span>{linked ? "Linked" : "Awaiting"}</span>
                </NavigationAction>
                {plan.sourceUrl ? (
                  <a
                    className="tf-navigation-row"
                    href={plan.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Original supplier invoice</span>
                    <span>View</span>
                  </a>
                ) : null}
                <ActionLink
                  variant="navigation"
                  className="tf-action-row"
                  href={`/r/${purchase}?history=1`}
                >
                  <span>History &amp; linked records</span>
                  <span>Open</span>
                </ActionLink>
          </>
        ) : null}
      </div>
      {mode === "return" ? (
        <PrimaryActionBar flow>
          {!compactPieces && <div className="purchase-return-review-total"><span>{searching && !quantity ? `No items selected · ${plan?.invoice || "Original purchase"}` : selectedLabel}</span>{total > 0 && <strong>{returnMoney(total)}</strong>}</div>}
          <Button
            variant="primary"
            disabled={loading || !quantity || Boolean(validationIssue)}
            onClick={review}
          >
            Review return
          </Button>
          {searching ? <small>{quantity ? "Review the selected goods before confirming." : "Choose an eligible item before reviewing."}</small> : <Button className={compactPieces ? undefined : "purchase-document-back"} disabled={busy || Boolean(intent)} onClick={() => router.push("/purchase")}>Cancel</Button>}
          {validationIssue && !validationIssue.includes("no longer available") && <small>{validationIssue}</small>}
        </PrimaryActionBar>
      ) : mode === "review" ? (
        <PrimaryActionBar flow>
          <div className="purchase-return-review-total"><span>{selectionQuantity(selectedUnitSummary)}</span><strong>{returnMoney(total)}</strong></div>
          <Button
            variant="primary"
            loading={busy}
            disabled={!lines.length || busy}
            onClick={() => void record()}
          >
            {intent
              ? "Check / retry saved return"
              : "Confirm return"}
          </Button>
          <Button className="purchase-document-back" disabled={busy || Boolean(intent)} onClick={()=>setMode("return")}>Back to return</Button>
        </PrimaryActionBar>
      ) : null}
      {recorded ? (
        <>
          <PrimaryActionBar flow>
            <Button onClick={()=>router.push(`/purchase/purchase-returns?purchase=${purchase}&event=${eventId || result.id}&view=document`)}>View return document</Button>
            <Button variant="primary" onClick={() => setShareOpen(true)}>
              Share return record
            </Button>
          </PrimaryActionBar>
          <div className="purchase-recorded-navigation">
            <ModuleNavigation
              pathname="/purchase"
              pending={pendingModule}
              onNavigate={setPendingModule}
            />
          </div>
        </>
      ) : null}
      {creditOpen && plan ? (
        <SupplierCreditNote
          purchaseId={purchase}
          batchId={eventId || result.id}
          invoice={plan.invoice}
          supplier={plan.supplier}
          expected={total}
          onClose={() => setCreditOpen(false)}
          onLinked={setLinked}
        />
      ) : null}
      {creditView && linked && plan ? (
        <SupplierCreditNoteView purchaseId={purchase} note={linked} invoice={plan.invoice} supplier={plan.supplier} expected={total} onClose={() => setCreditView(false)} />
      ) : null}
      {showDocument && (
        <PurchaseLinkedShare key={eventId || result.id} documentPreview purchaseId={purchase} recordId={eventId || result.id} kind="return"
          onClose={()=>router.replace(`/purchase/purchase-returns?purchase=${purchase}&event=${eventId || result.id}`)} />
      )}
      {shareOpen ? (
        <PurchaseLinkedShare
          purchaseId={purchase}
          recordId={eventId || result.id}
          kind="return"
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      {noteItem ? (
        <div className="purchase-return-note-overlay" data-figma-node="2387:9427">
        <Sheet compact title="Item note" onClose={() => setNoteItem(null)} headerAction={<span aria-hidden="true" />}>
          <EditableField label={`${notedItem?.supplierCode || notedItem?.code || notedItem?.name || "Item"} · item note`}>
            <textarea
              aria-label="Return item note"
              rows={1}
              maxLength={1000}
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
            />
          </EditableField>
          <Button variant="primary" onClick={() => {
            setNotes((current) => ({ ...current, [noteItem]: noteDraft }));
            setNoteItem(null);
          }}>
            Save note
          </Button>
          <Button onClick={() => setNoteItem(null)}>
            Cancel
          </Button>
        </Sheet>
        </div>
      ) : null}
      {pieceSelection && plan && !intent && mode === "return" && <PurchaseReturnPiecePicker
        key={scope + ":" + purchase} purchase={plan.purchaseId} supplier={plan.supplier}
        reference={[...new Set([plan.invoice, plan.reference].filter(Boolean))].join(" · ")} locations={plan.locations}
        initial={Object.values(allocations).flatMap(rows => rows.flatMap(row => row.pieces || []))}
        replacingQuantities={new Set(plan.items.flatMap(item => (allocations[item.id] || [])
          .filter(row => !row.pieces && row.quantity > 0)
          .map(row => JSON.stringify([item.sourceLine, item.colour, item.size, row.location]))))}
        onClose={() => setPieceSelection(false)} onUse={applyPieces} />}
      {scan ? (
        <Scanner
          open
          title="Scan return item"
          reviewOnly
          onClose={() => setScan(false)}
          renderPresentation={({ cameraArea, cameraIdle, startCamera, status, manualCode, setManualCode, lookup }) => (
            <ProductionFlow label="Scan return item" onClose={() => setScan(false)}>
              <TaskHeader title="Scan return item" context={`${plan?.invoice || "Purchase"} · selected purchase`} onBack={() => setScan(false)} backLabel="Back to return" />
              <div className="purchase-return-content purchase-return-scan" data-figma-node="2387:9992">
                <section className="purchase-return-scan-camera"><p>Scan an item from the selected purchase</p>{cameraIdle ? <button type="button" className="purchase-return-start-camera" aria-label="Start camera" onClick={() => void startCamera()}><Barcode size={44} aria-hidden="true" /><span>Start camera</span></button> : cameraArea}</section>
                <small>Scan a barcode belonging to {plan?.invoice}.{scanMatch ? "" : " No barcode matched yet."}</small>
                {(!cameraIdle || status !== "Point the camera at a QR code or barcode label.") && <p role="status">{status}</p>}
                <details><summary>Enter a barcode manually</summary><EditableField label="Barcode"><input aria-label="Return item barcode" value={manualCode} onChange={event => { setScanMatch(null); setManualCode(event.target.value); }} onKeyDown={event => { if (event.key === "Enter") void lookup(); }} /></EditableField><Button onClick={() => void lookup()}>Find item</Button></details>
                {scanMatch ? <section className="purchase-return-summary"><strong>{[scanMatch.name, scanMatch.colour, scanMatch.size].filter(Boolean).join(" · ")}</strong><small>Matched to this original purchase. Review available quantities before confirming a return.</small></section> : null}
              </div>
              <PrimaryActionBar flow><Button variant="primary" disabled={!scanMatch} onClick={() => { if (!scanMatch) return; if (!allocations[scanMatch.id]?.length) select(scanMatch); setSearch(""); setScan(false); }}>Use matched item</Button><Button onClick={() => setScan(false)}>Back to return</Button></PrimaryActionBar>
            </ProductionFlow>
          )}
          onScanValue={async (code,signal) => {
            setScanMatch(null);
            try {
              const response = await fetch(
                  `/api/purchase-invoices/reversal?id=${encodeURIComponent(purchase)}&code=${encodeURIComponent(code)}`,
                  { cache: "no-store",signal },
                ),
                body = await response.json();
              signal.throwIfAborted();
              if (!response.ok) throw Error(body.error);
              const matches = (body.scanItemIds || [])
                .map((id: string) => plan?.items.find((item) => item.id === id))
                .filter(Boolean) as Item[];
              if (matches.length !== 1)
                throw Error(
                  matches.length
                    ? "This code matches multiple eligible variants. Close the scanner and choose the exact colour and size."
                    : "This barcode is not currently returnable against this original purchase.",
                );
              const item = matches[0];
              setScanMatch(item);
              return true;
            } catch (failure) {
              // The scanner owns lookup errors; closing it preserves the return draft.
              throw failure;
            }
          }}
        />
      ) : null}
      {reasonOpen && <PurchaseReturnReason value={reason} onSave={value => {setReason(value);setReasonOpen(false);}} onClose={()=>setReasonOpen(false)} />}

    </section>
  );
}
