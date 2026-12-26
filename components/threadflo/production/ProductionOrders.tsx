"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Sheet, RecordIdentity, DirectoryRecord } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionTask } from "./ProductionTask";
import { ProductionOrderAmendments } from "./ProductionOrderAmendments";
import {
  ProductionPlanMedia,
  hasPendingPlanMedia,
} from "./ProductionPlanMedia";
import { ProductionSearchScan } from "./ProductionActions";
import {
  emptyOrder,
  type ProductionOrder,
  type ProductionOrderItem,
} from "@/lib/production/orders";
import { operationHash } from "@/lib/production/operation-hash";
import { DemandPlanning } from "./DemandPlanning";
import { ProductionSourceEvidence } from "../sales/ProductionSourceEvidence";
import { startFromWhatsapp } from "@/lib/whatsapp/start";
import { startFromAsked } from "@/lib/online-agent/start";
import type { UnplannedOrder } from "@/lib/production/demand-planning";
import {
  validProductionPlan,
  planWorkLabel,
} from "@/lib/production/plan-work-state";
import { validPlanHistory } from "@/lib/production/plan-history";
import { productionDetailReturnPath } from "@/lib/production/detail-navigation";
import "./production-issue.css";
import "./production-orders.css";
const Scanner = dynamic(
  () =>
    import("@/components/os/ProductCodeScannerDialog").then(
      (module) => module.ProductCodeScannerDialog,
    ),
  { ssr: false },
);

export async function orderJSON(url: string, body?: unknown) {
  const response = await fetch(
      url,
      body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : { cache: "no-store" },
    ),
    value = await response.json();
  if (!response.ok)
    throw Error(value.error || "Production planning unavailable");
  return value;
}
type Demand = {
  id: string;
  reference: string;
  revision: number;
  customer: string;
  neededBy?: string;
  sourceKind: "order" | "visit";
  lines: DemandLine[];
};
type DemandLine = {
  id: string;
  name: string;
  code?: string;
  productId?: string;
  colour?: string;
  size?: string;
  quantity: number;
  unplanned?: number;
  unit: string;
  instructions?: string;
  instructionVersion?: number;
  attachmentIds?: string[];
};
type Selection = { source: Demand; line: DemandLine; quantity: string };
type Progress = {
  state: "planned" | "in_progress" | "completed" | "needs_review";
  issues: number;
  activeIssues: number;
  ambiguous: boolean;
  items: {
    itemId: string;
    unit: string;
    planned: number;
    received: number;
    remaining: number;
  }[];
};
type View = "home" | "choose" | "select" | "form" | "detail" | "created";
type PlanningRequest = {
  entity: string;
  operationId: string;
  order?: ProductionOrder;
  planLines?: {
    orderId: string;
    lineId: string;
    revision: number;
    quantity: number;
  }[];
  planDraft?: ProductionOrder;
  [key: string]: unknown;
};
const key = (source: Demand, line: DemandLine) => `${source.id}:${line.id}`;
const compatibility = (line: DemandLine) =>
  `${line.productId || line.code?.trim().toLowerCase() || line.name.trim().toLowerCase()}:${line.unit}`;
const total = (rows: { quantity: number; unit: string }[]) => {
  const groups = new Map<string, number>();
  for (const row of rows)
    groups.set(row.unit, (groups.get(row.unit) || 0) + row.quantity);
  return [...groups]
    .map(([unit, quantity]) => `${quantity} ${unit}`)
    .join(" · ");
};
const item = (): ProductionOrderItem => ({
  id: crypto.randomUUID(),
  description: "",
  quantity: 1,
  unit: "pcs",
  instructions: { text: "", version: 1, attachmentIds: [] },
});

function batchDisplay(items: ProductionOrderItem[], choices: Selection[]) {
  if (items.length < 2) return null;
  const variants = items.map((item, index) => {
    const source = choices[index]?.line || item.instructions.sourceSnapshot;
    return {
      identity: item.productId || source?.code || "",
      colour: String(source?.colour || ""),
      size: String(source?.size || ""),
      name: item.description,
      unit: item.unit,
    };
  });
  const first = variants[0];
  if (!first.identity || variants.some(row =>
    row.identity !== first.identity || row.colour !== first.colour || row.size !== first.size ||
    row.name !== first.name || row.unit !== first.unit
  )) return null;
  const instructions = [...new Set(items.map(row => row.instructions.text))];
  return {
    ...first,
    variant: [first.colour, first.size].filter(Boolean).join(" "),
    quantity: items.reduce((n, row) => n + row.quantity, 0),
    instructions: instructions.length === 1 ? instructions[0] || "No additional instructions" : "Review each source’s instructions",
  };
}

/** P23–32/P58/P61–63: plans, not stock. The normal workspace contains only
 * real unfinished plans. Unplanned Sales demand is a contextual source picker,
 * not another list of purported Production work. */
export function ProductionOrders({
  entity,
  user,
  canWrite,
  onIssue,
  records = false,
}: {
  entity: string;
  user: string;
  canWrite: boolean;
  onIssue: (order: ProductionOrder) => void;
  records?: boolean;
}) {
  const params = useSearchParams(),
    wanted = params.get("order") || "",
    sourceWanted = params.get("sourceOrder") || "",
    linkedSource = params.get("sourceOrderFilter") || "",
    fromWhatsapp = params.get("fromWhatsapp") || "",
    makeFor = params.get("makeFor") || "";
  const router = useRouter();
  const [salesDemandActive, setSalesDemandActive] = useState(
      Boolean(sourceWanted),
    ),
    [salesDemandOpen, setSalesDemandOpen] = useState(Boolean(sourceWanted)),
    [salesDemand, setSalesDemand] = useState<UnplannedOrder[]>([]),
    [salesDemandLoading, setSalesDemandLoading] = useState(false),
    [salesDemandAttempt, setSalesDemandAttempt] = useState(0),
    [historyFor, setHistoryFor] = useState("");
  const resumeSalesDemand = useCallback(() => {
    setSalesDemandActive(true);
    setSalesDemandOpen(true);
  }, []);
  const [view, setView] = useState<View>("home"),
    [orders, setOrders] = useState<ProductionOrder[]>([]),
    [progress, setProgress] = useState<Record<string, Progress>>({}),
    [next, setNext] = useState<number | null>(null),
    [query, setQuery] = useState(""),
    [sourceQuery, setSourceQuery] = useState(""),
    [demand, setDemand] = useState<Demand[]>([]),
    [selected, setSelected] = useState<Record<string, Selection>>({}),
    [draft, setDraft] = useState<ProductionOrder | null>(null),
    [request, setRequest] = useState<PlanningRequest | null>(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [refresh, setRefresh] = useState(0),
    [sourceLoading, setSourceLoading] = useState(false),
    [sourceNext, setSourceNext] = useState<number | null>(null),
    [history, setHistory] = useState<
      { id: string; reference: string; status: string }[]
    >([]),
    [historyNext, setHistoryNext] = useState<number | null>(null),
    [historyError, setHistoryError] = useState(""),
    [historyLoading, setHistoryLoading] = useState(false),
    [instructions, setInstructions] = useState<{
      id: string;
      text: string;
    } | null>(null),
    [sourceSheet, setSourceSheet] = useState(false),
    [planSummary, setPlanSummary] = useState(false),
    [previewLine, setPreviewLine] = useState<{ source: Demand; line: DemandLine } | null>(null),
    [scan, setScan] = useState<"plans" | "sources" | null>(null),
    [quarantined, setQuarantined] = useState(false),
    [unfinished, setUnfinished] = useState(false),
    [startOver, setStartOver] = useState(0);
  const cache = `threadflo:production-order:v1:${user}:${entity}`,
    lock = useRef(false),
    generation = useRef(0),
    opening = useRef(""),
    moreLock = useRef(false),
    ready = useRef(false),
    // What "Make more" filled in. Until the owner changes it nothing is kept, so only looking leaves no order behind on this device.
    asked = useRef<{ makeFor: string; plan: ProductionOrder | null } | null>(null);
  const selectionReturn = useRef<"choose" | "form">("choose"),
    selectionBefore = useRef<Record<string, Selection>>({});
  const demandSequence = useRef(0),
    demandLast = useRef(""),
    selectingSources = view === "select";
  function cancelSelection() {
    setSelected(selectionBefore.current);
    setView(selectionReturn.current);
  }
  const blocked = busy || Boolean(request) || !canWrite || quarantined;
  useEffect(() => {
    ready.current = false;
    ++demandSequence.current;
    demandLast.current = "";
    ++generation.current;
    setRequest(null);
    setDraft(null);
    setView("home");
    setSelected({});
    setError("");
    setQuarantined(false);
    try {
      const original = JSON.parse(localStorage.getItem(cache) || "null"),
        saved = JSON.parse(localStorage.getItem(cache + ":draft") || "null");
      if (original) {
        if (
          original.entity !== entity ||
          typeof original.operationId !== "string"
        )
          throw Error("Retained planning scope could not be verified");
        setRequest(original);
        setDraft(original.order || original.planDraft || null);
        setView("form");
      } else if (saved?.draft?.entity === entity) {
        if (saved.source)
          throw Error(
            "Earlier source-linked planning draft requires its original source recovery.",
          );
        if (saved.makeFor) asked.current = { makeFor: saved.makeFor, plan: null };
        setDraft(saved.draft);
        setSelected(saved.selected || {});
        setView("form");
      }
    } catch {
      setQuarantined(true);
      setError(
        "Retained planning data could not be read. Your device copy is preserved; do not create a replacement plan.",
      );
    }
    try {
      if (localStorage.getItem(`threadflo:demand-plan:v1:${user}:${entity}`))
        resumeSalesDemand();
    } catch {
      setQuarantined(true);
      setError("Planning recovery storage unavailable. Keep this device.");
    }
    ready.current = true;
  }, [cache, entity, user, resumeSalesDemand]);
  // A job approved in WhatsApp starts a plan. An unfinished plan on this device is never replaced by it.
  useEffect(() => {
    if (!fromWhatsapp || !canWrite) return;
    const controller = new AbortController();
    try {
      const kept =
        localStorage.getItem(cache) || localStorage.getItem(cache + ":draft");
      if (kept) {
        const old = JSON.parse(kept);
        if ((old.order || old.planDraft || old.draft)?.id !== fromWhatsapp)
          setNotice(
            "Finish this Production Order first. Then open the job from WhatsApp again.",
          );
        return;
      }
    } catch {
      return; // The recovery above already explains an unreadable draft.
    }
    void startFromWhatsapp(fromWhatsapp, entity, controller.signal)
      .then((start) => {
        if (controller.signal.aborted) return;
        if (start.plan) {
          setDraft(start.plan);
          setSelected({});
          setView("form");
        } else router.replace(start.href);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [fromWhatsapp, entity, cache, canWrite, router]);
  // Shoppers asked for a sold out piece on the shop's website and the owner pressed Make more. The plan is filled in, not saved.
  useEffect(() => {
    if (!makeFor || !canWrite) return;
    const controller = new AbortController();
    try {
      const kept = JSON.parse(localStorage.getItem(cache + ":draft") || "null");
      if (localStorage.getItem(cache) || kept) {
        // An order already begun for the same piece is simply opened again.
        setUnfinished(kept?.makeFor !== makeFor);
        return;
      }
    } catch {
      return; // The recovery above already explains an unreadable draft.
    }
    void startFromAsked(makeFor, entity, controller.signal)
      .then((plan) => {
        if (controller.signal.aborted) return;
        asked.current = { makeFor, plan };
        setUnfinished(false);
        setDraft(plan);
        setSelected({});
        setView("form");
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [makeFor, entity, cache, canWrite, startOver]);
  useEffect(() => {
    if (!request) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const pop = (event: PopStateEvent) => {
      event.stopImmediatePropagation();
      window.history.forward();
      setError("Recover the original planning confirmation before leaving.");
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", pop, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", pop, true);
    };
  }, [request]);
  async function loadPage(offset: number, signal?: AbortSignal) {
    if (linkedSource) {
      const response = await fetch(
          `/api/production/orders?${new URLSearchParams({
            entity,
            sourceOrder: linkedSource,
            offset: String(offset),
          })}`,
          { cache: "no-store", signal },
        ),
        body = await response.json();
      if (
        !response.ok ||
        !Array.isArray(body.orders) ||
        !body.orders.every((value: unknown) =>
          validProductionPlan(value, entity),
        )
      )
        throw Error(
          body.error || "Linked Production Orders could not be verified.",
        );
      return {
        orders: body.orders as ProductionOrder[],
        progress: {} as Record<string, Progress>,
        next: body.next as number | null,
      };
    }
    const response = await fetch(
        `/api/production/orders?${new URLSearchParams({ entity, view: "progress", q: query, state: records ? "completed" : "active", offset: String(offset) })}`,
        { cache: "no-store", signal },
      ),
      body = await response.json();
    if (!response.ok) throw Error(body.error || "Production plans unavailable");
    if (
      !Array.isArray(body.orders) ||
      !body.orders.every((value: unknown) =>
        validProductionPlan(value, entity),
      ) ||
      !body.progress ||
      typeof body.progress !== "object"
    )
      throw Error(
        "Production plans could not be verified. No work status is inferred.",
      );
    return body as {
      orders: ProductionOrder[];
      progress: Record<string, Progress>;
      next: number | null;
    };
  }
  useEffect(() => {
    const controller = new AbortController();
    ++generation.current;
    setLoading(true);
    setOrders([]);
    const timer = setTimeout(() => {
      void loadPage(0, controller.signal)
        .then((body) => {
          if (!controller.signal.aborted) {
            setOrders(body.orders);
            setProgress(body.progress);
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
    // The immutable query/scope owns this result generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, query, records, refresh, linkedSource]);
  async function more() {
    if (moreLock.current || next === null) return;
    moreLock.current = true;
    setLoading(true);
    const version = generation.current;
    try {
      const body = await loadPage(next);
      if (generation.current === version) {
        setOrders((old) => [
          ...old,
          ...body.orders.filter(
            (row) => !old.some((prior) => prior.id === row.id),
          ),
        ]);
        setProgress((old) => ({ ...old, ...body.progress }));
        setNext(body.next);
      }
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      moreLock.current = false;
      setLoading(false);
    }
  }
  async function open(id: string) {
    if (request || busy) return;
    setError("");
    try {
      const body = await orderJSON(
        `/api/production/orders?${new URLSearchParams({ entity, id, view: "progress" })}`,
      );
      if (
        !Array.isArray(body.orders) ||
        body.orders.length !== 1 ||
        !validProductionPlan(body.orders[0], entity) ||
        body.orders[0].id !== id
      )
        throw Error("The original Production Order could not be verified.");
      setDraft(body.orders[0]);
      setProgress((old) => ({ ...old, ...body.progress }));
      setSelected({});
      setView("detail");
    } catch (reason) {
      setError((reason as Error).message);
    }
  }
  useEffect(() => {
    if (!wanted || opening.current === wanted || !ready.current) return;
    if (request || quarantined) return;
    opening.current = wanted;
    void open(wanted);
    // Opening a supplied source never replaces an unresolved retained command.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, entity, request, quarantined]);
  useEffect(() => {
    if (!draft || !["detail", "created"].includes(view)) {
      setHistory([]);
      return;
    }
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryFor("");
    setHistory([]);
    setHistoryError("");
    void fetch(
      `/api/production/orders/history?${new URLSearchParams({ entity, id: draft.id, offset: "0" })}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Linked work unavailable");
        if (!validPlanHistory(body, 0))
          throw Error(
            "Linked work could not be verified. No work status is inferred.",
          );
        if (!controller.signal.aborted) {
          setHistoryFor(draft.id);
          setHistory(body.jobs || []);
          setHistoryNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setHistoryError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [draft, view, entity, refresh]);
  async function loadDemand(source = "", offset = 0) {
    const sequence = ++demandSequence.current;
    demandLast.current = `${entity}:${sourceQuery}`;
    setSourceLoading(true);
    setError("");
    try {
      const body = await orderJSON(
        `/api/production/orders?${new URLSearchParams({ entity, view: "demand", q: sourceQuery, offset: String(offset), ...(source ? { source } : {}) })}`,
      );
      if (sequence !== demandSequence.current) return [];
      setDemand((old) =>
        offset
          ? [
              ...old,
              ...(body.pending || []).filter(
                (row: Demand) => !old.some((prior) => prior.id === row.id),
              ),
            ]
          : body.pending || [],
      );
      setSourceNext(body.next ?? null);
      setView("select");
      return body.pending as Demand[];
    } catch (reason) {
      if (sequence === demandSequence.current)
        setError((reason as Error).message);
      return [];
    } finally {
      if (sequence === demandSequence.current) setSourceLoading(false);
    }
  }
  // Sales' approved direct and fulfilment planning keep their reviewed
  // execution additions, source evidence and recovery store. They call the
  // same atomic plan command as the Production workspace; no parallel ledger.
  useEffect(() => {
    if (!salesDemandActive) return;
    const controller = new AbortController();
    setSalesDemandLoading(true);
    void orderJSON(
      `/api/production/orders?entity=${encodeURIComponent(entity)}`,
    )
      .then((body) => {
        if (
          !Array.isArray(body.pending) ||
          body.pending.some((row: UnplannedOrder) => !Array.isArray(row?.lines))
        )
          throw Error("Original Sales demand could not be verified.");
        if (!controller.signal.aborted) setSalesDemand(body.pending);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSalesDemandLoading(false);
      });
    return () => controller.abort();
  }, [entity, salesDemandActive, salesDemandAttempt, refresh]);
  useEffect(() => {
    if (!selectingSources || demandLast.current === `${entity}:${sourceQuery}`)
      return;
    const timer = setTimeout(() => {
      void loadDemand();
    }, 200);
    return () => clearTimeout(timer);
    // Selection is independent of loaded pages; searching cannot erase allocations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceQuery, selectingSources, entity]);
  useEffect(() => {
    if (
      !ready.current ||
      !draft ||
      draft.revision ||
      view !== "form" ||
      request ||
      asked.current?.plan === draft
    )
      return;
    try {
      retain(draft);
    } catch {
      setError("Could not retain this planning draft. Keep it open.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- retain only reads what is listed here
  }, [cache, draft, selected, view, request]);
  function retain(plan: ProductionOrder) {
    localStorage.setItem(
      cache + ":draft",
      JSON.stringify({ draft: plan, selected, ...(asked.current ? { makeFor: asked.current.makeFor } : {}) }),
    );
  }
  /** Made, or left: opening this page again must not start another order for the same shoppers. */
  function leaveAsked() {
    asked.current = null;
    setUnfinished(false);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("makeFor")) return;
    url.searchParams.delete("makeFor");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
  }
  function home() {
    if (busy || request) return;
    setView("home");
    setDraft(null);
    setInstructions(null);
    setPlanSummary(false);
    setNotice("");
    setError("");
    leaveAsked();
    setRefresh((value) => value + 1);
    // Leaving a linked detail: drop its params (keep section/entity/filters) so reload stays on the list.
    const url = new URL(window.location.href);
    if (url.searchParams.has("order") || url.searchParams.has("returnTo") || url.searchParams.has("fromWhatsapp")) {
      url.searchParams.delete("order");
      url.searchParams.delete("returnTo");
      url.searchParams.delete("fromWhatsapp");
      opening.current = "";
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    }
  }
  function change(fn: (draft: ProductionOrder) => void) {
    if (blocked || !draft) return;
    setDraft((old) => {
      const next = structuredClone(old!);
      fn(next);
      return next;
    });
  }
  function toggle(source: Demand, line: DemandLine) {
    const id = key(source, line);
    setSelected((old) => {
      const next = { ...old };
      if (next[id]) delete next[id];
      else next[id] = { source, line, quantity: String(line.quantity) };
      return next;
    });
  }
  function formFromSources(choices = selected) {
    const rows = Object.values(choices);
    if (!rows.length) return;
    const order =
      draft && !draft.revision && selectionReturn.current === "form"
        ? structuredClone(draft)
        : emptyOrder(entity);
    order.name ||=
      rows.length === 1 ? rows[0].source.customer : "Batch production";
    order.workType ||= "";
    order.due ||=
      rows
        .map((row) => row.source.neededBy || "")
        .filter(Boolean)
        .sort()[0] || "";
    order.items = rows.map((row) => ({
      id: crypto.randomUUID(),
      description: row.line.name,
      productId: row.line.productId,
      quantity: Number(row.quantity),
      unit: row.line.unit,
      instructions: {
        text: row.line.instructions || "",
        version: row.line.instructionVersion || 1,
        attachmentIds: row.line.attachmentIds || [],
        sourceLineId: row.line.id,
        sourceRevision: row.source.revision,
      },
    }));
    setDraft(order);
    setView("form");
    setError("");
  }
  const choices = Object.values(selected),
    compatible =
      new Set(choices.map((row) => compatibility(row.line))).size <= 1;
  const valid = Boolean(
    draft &&
    draft.workType.trim() &&
    (!choices.length || (draft.name.trim() && compatible)) &&
    draft.items.length &&
    draft.items.every(
      (row) =>
        row.description.trim() &&
        Number.isFinite(row.quantity) &&
        row.quantity > 0,
    ) &&
    choices.every(
      (row) =>
        Number(row.quantity) > 0 && Number(row.quantity) <= row.line.quantity,
    ),
  );
  async function save(original?: PlanningRequest) {
    if (lock.current || !canWrite || (!draft && !request && !original)) return;
    if (!request && !original && draft) {
      try {
        if (await hasPendingPlanMedia(user, entity, draft.id)) {
          setError(
            "An instruction reference is still retained on this device. Open Photos / video / voice and retry it before confirming this plan.",
          );
          return;
        }
      } catch {
        setError(
          "Could not verify private reference recovery. Nothing submitted; keep this plan open.",
        );
        return;
      }
    }
    if (lock.current) return;
    const retry = Boolean(request),
      body: PlanningRequest = request ||
        original || {
          entity,
          operationId: crypto.randomUUID(),
          ...(choices.length
            ? {
                name: draft!.name,
                workType: draft!.workType,
                due: draft!.due,
                planLines: choices.map((row) => ({
                  orderId: row.source.id,
                  lineId: row.line.id,
                  revision: row.source.revision,
                  quantity: Number(row.quantity),
                })),
                planDraft: draft!,
              }
            : { order: draft! }),
        };
    try {
      localStorage.setItem(cache, JSON.stringify(body));
    } catch {
      setError("Could not retain the original operation. Nothing submitted.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setRequest(body);
    setError("");
    try {
      const hash = await operationHash(body),
        response = await fetch("/api/production/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        ack = await response.json();
      if (!response.ok) {
        if (!retry && ack.code === "production_plan_not_committed") {
          localStorage.removeItem(cache);
          setRequest(null);
        }
        throw Error(
          ack.error ||
            "Planning outcome not confirmed. Keep the original request.",
        );
      }
      const saved = ack.order as ProductionOrder;
      if (
        ack.version !== 1 ||
        ack.entity !== entity ||
        ack.operationId !== body.operationId ||
        ack.requestHash !== hash ||
        saved?.entity !== entity ||
        (body.order &&
          (saved.id !== body.order.id ||
            saved.revision !== body.order.revision + 1)) ||
        (body.planLines &&
          (saved.sourceAllocations?.length !== body.planLines.length ||
            body.planLines.some(
              (line) =>
                !saved.sourceAllocations?.some(
                  (source) =>
                    source.orderId === line.orderId &&
                    source.lineId === line.lineId &&
                    source.revision === line.revision &&
                    source.quantity === line.quantity,
                ),
            )))
      )
        throw Error(
          "The planning acknowledgement does not match its original sources. Retry only the retained operation.",
        );
      localStorage.removeItem(cache);
      localStorage.removeItem(cache + ":draft");
      setRequest(null);
      setDraft(saved);
      setSelected({});
      setView("created");
      leaveAsked();
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function moreHistory() {
    if (!draft || historyNext === null || historyLoading) return;
    setHistoryLoading(true);
    try {
      const body = await orderJSON(
        `/api/production/orders/history?${new URLSearchParams({ entity, id: draft.id, offset: String(historyNext) })}`,
      );
      if (!validPlanHistory(body, historyNext))
        throw Error("Earlier linked work could not be verified.");
      setHistory((old) => [
        ...old,
        ...body.jobs.filter(
          (row: { id: string }) => !old.some((prior) => prior.id === row.id),
        ),
      ]);
      setHistoryNext(body.next ?? null);
    } catch (reason) {
      setHistoryError((reason as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  }
  const context = draft && progress[draft.id],
    linked = Boolean(
      draft?.sourceOrderId ||
      draft?.sourceVisitId ||
      draft?.sourceAllocations?.length,
    ),
    readOnlyEdit = linked || Boolean(context?.issues || history.length),
    savedSources = [...new Set([draft?.sourceReference, ...(draft?.sourceAllocations?.map(row => row.reference) || [])].filter((ref): ref is string => Boolean(ref)))],
    selectedOrders = new Set(choices.map((row) => row.source.id)).size,
    visibleOrders = linkedSource
      ? orders.filter((order) =>
          [
            order.reference,
            order.name,
            order.sourceReference || "",
            ...order.items.map((item) => item.description),
          ]
            .join(" ")
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
      : orders;
  const grouped = draft && (selectedOrders > 1 || savedSources.length > 1) ? batchDisplay(draft.items, choices) : null;
  function updateSourceQuantity(index: number, value: string) {
    const row = choices[index];
    setSelected(current => ({...current, [key(row.source, row.line)]: {...row, quantity:value}}));
    change(plan => { plan.items[index].quantity = Number(value); });
  }
  return (
    <>
      {salesDemandActive ? (
        <DemandPlanning
          entity={entity}
          user={user}
          orders={salesDemand}
          open={salesDemandOpen}
          initialOrder={sourceWanted}
          fulfilmentEntry={params.get("sourceContext") === "fulfilment"}
          orderEntry={params.get("sourceContext") === "order"}
          canWrite={canWrite && !request && !quarantined}
          onOpen={resumeSalesDemand}
          onClose={() => setSalesDemandOpen(false)}
          onCreated={() => setRefresh((value) => value + 1)}
          onIssue={onIssue}
        />
      ) : null}
      {salesDemandOpen && salesDemandLoading ? (
        <p role="status">Loading original Sales demand…</p>
      ) : null}
      {salesDemandOpen && error ? (
        <p role="alert">
          {error}
          <Button
            variant="navigation"
            onClick={() => setSalesDemandAttempt((value) => value + 1)}
          >
            Retry original Sales demand
          </Button>
        </p>
      ) : null}
      <section
        className="production-orders-home"
        aria-label={
          records ? "Completed orders" : "Active orders"
        }
      >
        <ProductionSearchScan
          label="Production orders"
          placeholder={
            records
              ? "Search completed production orders"
              : "Search order, customer or item"
          }
          value={query}
          onChange={setQuery}
          onScan={() => setScan("plans")}
          disabled={busy}
        />
        <h2 className="production-orders-section-title">
          {records ? "Completed orders" : "Active orders"}
        </h2>
        {notice ? (
          <p role="status" className="production-caption">
            {notice}
          </p>
        ) : null}
        {error && view === "home" ? (
          <p role="alert">
            {error}
            <Button onClick={() => setRefresh((value) => value + 1)}>
              Retry plans
            </Button>
          </p>
        ) : null}
        {loading ? <p role="status">Loading production plans…</p> : null}
        {visibleOrders.map((order) => (
          <button
            type="button"
            key={order.id}
            className="tf-directory-row production-order-list-card"
            disabled={busy || Boolean(request)}
            onClick={() => void open(order.id)}
          >
            <RecordIdentity
              name={order.name || order.items[0]?.description || order.reference}
              detail={[order.reference, order.sourceReference ||
                [...new Set(order.sourceAllocations?.map(source => source.reference).filter(Boolean))].join(" · ") || "For stock",
                order.workType].filter(Boolean).join(" · ")}
            />
            <span className="production-order-progress">{
              progress[order.id]?.state === "needs_review" ? "Attribution needs review" :
              progress[order.id]?.state === "in_progress" ? "In progress" :
              progress[order.id]?.state === "completed" ? "Completed" :
              progress[order.id]?.state === "planned" ? "Planned" : planWorkLabel(order)
            }</span>
            <Image src="/approved/icons/people-chevron.svg" width={16} height={16} alt="" />
          </button>
        ))}
        {!loading && !error && !visibleOrders.length ? (
          <p className="production-caption">
            {query
              ? "No matching Production Orders."
              : records
                ? "No completed Production Orders."
                : "No active Production Orders."}
          </p>
        ) : null}
        {next !== null ? (
          <Button disabled={loading} onClick={() => void more()}>
            Load more plans
          </Button>
        ) : null}
      </section>
      {!records ? (
        <PrimaryActionBar className="production-home-dock">
          <Button
            variant="primary"
            disabled={blocked}
            onClick={() => {
              setView("choose");
              setDraft(null);
              setSelected({});
              setError("");
            }}
          >
            New Production Order
          </Button>
        </PrimaryActionBar>
      ) : null}
      {!salesDemandOpen &&
      view === "detail" &&
      draft &&
      readOnlyEdit &&
      !request ? (
        <ProductionOrderAmendments
          key={`${user}:${entity}:${draft.id}`}
          entity={entity}
          orderId={draft.id}
          requestJobId={params.get("requestJob") || undefined}
          salesSummary={params.get("salesSummary") || undefined}
          user={user}
          onIssue={order => {
            onIssue(order);
            setDraft(null);
            setView("home");
          }}
          canWrite={canWrite}
          onBack={() => {
            const destination = productionDetailReturnPath(
              params.get("returnTo") || "",
              draft,
              entity,
            );
            if (destination) router.push(destination);
            else home();
          }}
          onSaved={() => setRefresh((value) => value + 1)}
        />
      ) : !salesDemandOpen && (view !== "home" || request) ? (
        <ProductionTask
          title={
            view === "choose"
              ? "New Production Order"
              : view === "select"
                ? "Select Sales Orders"
                : "Production Order"
          }
          node={
            view === "choose"
              ? "2940:24003"
              : view === "select"
                ? choices.length > 1 ? "2940:24042" : choices.length ? "2941:26655" : "2941:26607"
                : view === "form"
                  ? choices.length
                    ? selectedOrders === 1 ? "2941:25054" : "2941:23944"
                    : "2941:24989"
                  : view === "created"
                    ? linked ? (new Set(draft?.sourceAllocations?.map(row => row.orderId)).size > 1 ? "2941:25125" : "2941:25994") : "2941:25943"
                    : "2435:5257"
          }
          context={view === "select" ? "Production order" : view === "created" ? draft?.reference : view === "form" && selectedOrders === 1 ? "From " + choices[0].source.reference : view === "form" && selectedOrders > 1 ? "From " + selectedOrders + " Sales Orders" : view === "form" && !linked && !choices.length ? "For stock" : undefined}
          className={`production-plan-task${view === "choose" || view === "select" ? " production-source-task checkout-native-task" : view === "created" || view === "form" ? " production-plan-document" : ""}`}
          locked={busy || Boolean(request)}
          onBack={() => {
            if (view === "select") cancelSelection();
            // Only looked at, from "Make more": back to the piece shoppers asked for.
            else if (draft && asked.current?.plan === draft && window.history.length > 1) router.back();
            else if (view === "form" && !draft?.revision)
              setView(choices.length ? "select" : "choose");
            else home();
          }}
          footer={
            view === "choose" ? undefined : view === "select" ? (
              <>
                <Button variant="primary" disabled={!choices.length || !compatible || blocked} onClick={() => formFromSources()}>
                  Continue with {choices.length} {choices.length === 1 ? "line" : "lines"}
                </Button>
                <Button disabled={busy || Boolean(request)} onClick={cancelSelection}>Cancel</Button>
              </>
            ) : request ? (
              <Button
                variant="primary"
                loading={busy}
                onClick={() => void save(request)}
              >
                Retry original planning save
              </Button>
            ) : view === "form" ? (
              <>
                <Button
                  variant="primary"
                  disabled={!valid || blocked}
                  loading={busy}
                  onClick={() => void save()}
                >
                  {draft?.revision
                    ? "Save Production Order"
                    : "Create Production Order"}
                </Button>
                <Button
                  onClick={() => {
                    if (!draft) return;
                    try {
                      retain(draft);
                      setNotice("Planning draft saved on this device.");
                      home();
                    } catch {
                      setError("Could not retain this draft. Keep it open.");
                    }
                  }}
                >
                  Save draft
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="primary"
                  disabled={
                    blocked ||
                    !context ||
                    context.ambiguous ||
                    context.state === "completed" ||
                    historyLoading ||
                    Boolean(historyError) ||
                    (draft && historyFor !== draft.id) ||
                    draft?.status !== "planned"
                  }
                  onClick={() => {
                    if (
                      draft &&
                      context &&
                      !context.ambiguous &&
                      context.state !== "completed" &&
                      !historyLoading &&
                      !historyError &&
                      historyFor === draft.id
                    ) {
                      onIssue(draft);
                      setDraft(null);
                      setView("home");
                    }
                  }}
                >
                  Create Job Issue
                </Button>
                <Button onClick={home}>{view === "created" ? "Done" : "Back to Production Orders"}</Button>
              </>
            )
          }
        >
          {error ? <p role="alert">{error}</p> : null}
          {view === "form" && notice ? <p role="status">{notice}</p> : null}
          {view === "form" && unfinished ? (
            <>
              <p role="status">You had not finished this Production Order.</p>
              {request ? null : (
                <Button
                  disabled={blocked}
                  onClick={() => {
                    localStorage.removeItem(cache + ":draft");
                    asked.current = null;
                    setStartOver((value) => value + 1);
                  }}
                >
                  Clear it and start the one shoppers asked for
                </Button>
              )}
            </>
          ) : null}
          {request ? (
            <p className="production-caption">
              Planning outcome unconfirmed. Your original request is retained;
              do not create another plan for these goods.
            </p>
          ) : null}
          {request ? (
            <section className="production-plan-context">
              <strong>Original planning confirmation</strong>
              <small>
                {request.planLines
                  ? "Sales Order line allocations retained"
                  : "For-stock plan retained"}
              </small>
              {(request.planDraft || request.order)?.items.map((row) => (
                <div key={row.id}>
                  <span>{row.description}</span>
                  <small>
                    {row.quantity} {row.unit}
                  </small>
                </div>
              ))}
              <p className="production-caption">
                The editor is locked until this exact operation is acknowledged.
                Retrying cannot create a second plan.
              </p>
            </section>
          ) : view === "choose" ? (
            <>
              <h2>What is this production for?</h2>
              <DirectoryRecord
                name="From Sales Orders"
                detail="Choose items from one or more orders"
                disabled={blocked || sourceLoading}
                onClick={() => {
                  selectionReturn.current = "choose";
                  selectionBefore.current = {};
                  setSelected({});
                  setDraft(null);
                  void loadDemand();
                }}
              />
              <DirectoryRecord
                name="For stock"
                detail="Make or finish items without a Sales Order"
                disabled={blocked}
                onClick={() => {
                  const value = emptyOrder(entity);
                  value.items = [item()];
                  setDraft(value);
                  setSelected({});
                  setView("form");
                }}
              />
              <p className="production-caption">This is only a plan. Stock moves when you give out or receive work.</p>
              {sourceLoading ? (
                <p role="status">Loading actual Sales demand…</p>
              ) : null}
            </>
          ) : view === "select" ? (
            <>
              <ProductionSearchScan
                label="Sales Order lines"
                placeholder="Search sales order or customer"
                value={sourceQuery}
                onChange={setSourceQuery}
                onScan={() => setScan("sources")}
                disabled={busy}
              />
              {demand
                .filter((source) =>
                  `${source.customer} ${source.reference} ${source.lines.map((line) => line.name).join(" ")}`
                    .toLowerCase()
                    .includes(sourceQuery.toLowerCase()),
                )
                .flatMap((source) =>
                  source.lines.map((line) => {
                    const checked = Boolean(selected[key(source, line)]);
                    const amount = `${line.quantity} ${line.unit}`;
                    const due = source.neededBy && new Date(`${source.neededBy}T12:00:00`);
                    const detail = [
                      line.name, [line.colour, line.size].filter(Boolean).join(" "), amount,
                      due && Number.isFinite(due.getTime()) && `Due ${due.toLocaleDateString("en-IN", {day: "numeric", month: "short"})}`,
                    ].filter(Boolean).join(" · ");
                    return (
                      <article className="tf-directory-row production-source-line" key={key(source, line)}>
                        <button type="button" role="checkbox" aria-checked={checked} aria-label={`${source.reference} ${line.name}`}
                          disabled={blocked} onClick={() => toggle(source, line)}>
                          <span className="tf-selection-circle" aria-hidden="true" data-selected={checked} />
                          <RecordIdentity name={`${source.reference} · ${source.customer}`} detail={detail} />
                        </button>
                        <button type="button" className="tf-directory-value" aria-label={`View source details for ${source.reference} ${line.name}`}
                          onClick={() => setPreviewLine({source, line})}>{amount}</button>
                      </article>
                    );
                  }),
                )}
              <p className="production-caption">
                Choose items that need the same work.
              </p>
              {sourceNext !== null ? (
                <Button
                  disabled={sourceLoading}
                  onClick={() => void loadDemand("", sourceNext)}
                >
                  More Sales Orders
                </Button>
              ) : null}
              {!compatible ? (
                <p role="alert">
                  Choose the same explicit reference / variant and unit for one
                  batch. Each customer’s instructions remain separate.
                </p>
              ) : null}
            </>
          ) : view === "form" && draft ? (
            <>
              {choices.length ? (
                <DirectoryRecord
                  name={selectedOrders === 1 ? choices[0].source.reference + " · " + choices[0].source.customer : selectedOrders + " Sales Orders"}
                  detail={choices.map(row => `${selectedOrders === 1 ? row.line.name : row.source.reference} · ${row.quantity} ${row.line.unit}`).join(" / ")}
                  onClick={() => setSourceSheet(true)}
                />
              ) : !linked ? <small className="production-caption production-plan-status">For stock · no Sales Order linked</small> : null}
              <label className="production-issue-field">
                <span>Order name</span>
                <input
                  aria-label="Production Order name"
                  maxLength={200}
                  value={draft.name}
                  disabled={blocked}
                  onChange={(event) =>
                    change((draft) => {
                      draft.name = event.target.value;
                    })
                  }
                />
              </label>
              <label className="production-issue-field">
                <span>Work type</span>
                <input
                  aria-label="Production work type"
                  maxLength={120}
                  value={draft.workType}
                  disabled={blocked}
                  onChange={(event) =>
                    change((draft) => {
                      draft.workType = event.target.value;
                    })
                  }
                />
              </label>
              <h2>Items</h2>
              {grouped ? (
                <section className="production-plan-item">
                  <div className="production-plan-item-heading">
                    <strong>{grouped.name}</strong>
                    <small>{[grouped.variant, ...new Set(choices.map(row => row.source.reference))].filter(Boolean).join(" · ")}</small>
                  </div>
                  <div className="production-plan-two">
                    <button type="button" className="production-issue-field production-allocation-field"
                      aria-label="Edit source quantities" disabled={blocked} onClick={() => setSourceSheet(true)}>
                      <span>Make · {grouped.unit}</span><strong>{grouped.quantity}</strong>
                    </button>
                    <div className="production-issue-field"><span>Will become</span><strong>{grouped.name}</strong></div>
                  </div>
                  <DirectoryRecord name="Instructions" detail={grouped.instructions} onClick={() => setSourceSheet(true)} />
                  <DirectoryRecord name="Photos / video / voice" detail="View source references" onClick={() => setSourceSheet(true)} />
                </section>
              ) : draft.items.map((row, index) => (
                <section className="production-plan-item" key={row.id}>
                  <div className="production-plan-item-heading">
                    <strong>{row.description || "New item"}</strong>
                    <small>{choices[index]
                      ? [[choices[index].line.colour, choices[index].line.size].filter(Boolean).join(" "), choices[index].source.reference].filter(Boolean).join(" · ")
                      : "Will become"}</small>
                  </div>
                  <div className="production-plan-two">
                    <div className="production-issue-field">
                      <span>Make · {choices.length ? row.unit : (
                        <select aria-label={`Planned unit ${index + 1}`} value={row.unit} disabled={blocked}
                          onChange={event => change(draft => { draft.items[index].unit = event.target.value; })}>
                          {["pcs", "m", "kg", "sets"].map(unit => <option key={unit}>{unit}</option>)}
                        </select>
                      )}</span>
                      <input
                        aria-label={`Planned quantity ${index + 1}`}
                        type="number"
                        min="0"
                        step="any"
                        value={choices[index]?.quantity ?? row.quantity}
                        disabled={blocked}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (choices[index]) updateSourceQuantity(index, value);
                          else change(plan => { plan.items[index].quantity = Number(value); });
                        }}
                      />
                    </div>
                    <label className="production-issue-field">
                      <span>Will become</span>
                      <input aria-label={`Planned item ${index + 1}`} maxLength={500}
                        value={row.description} readOnly={Boolean(choices.length)} disabled={blocked}
                        onChange={event => change(draft => { draft.items[index].description = event.target.value; })} />
                    </label>
                  </div>
                  <DirectoryRecord name="Instructions" detail={row.instructions.text || "Add instructions"}
                    onClick={() => setInstructions({id:row.id, text:row.instructions.text})} />
                  <DirectoryRecord name="Photos / video / voice"
                    detail={row.instructions.attachmentIds.length || row.instructions.executionAttachments?.length ? "View reference files" : "Add reference files"}
                    onClick={() => setInstructions({id:row.id, text:row.instructions.text})} />
                </section>
              ))}
              {
                <button type="button" className="production-plan-add" aria-label="Add item"
                  disabled={blocked}
                  onClick={() => {
                    if (choices.length) {
                      selectionReturn.current = "form";
                      selectionBefore.current = structuredClone(selected);
                      void loadDemand();
                      return;
                    }
                    change((draft) => {
                      draft.items.push(item());
                    });
                  }}
                >
                  + Add item
                </button>
              }
              <p className="production-caption">No stock moves yet.</p>
            </>
          ) : draft ? (
            <>
              {draft.status === "planned" && !historyLoading && !historyError && historyFor === draft.id && !history.length && (
                <small className="production-caption production-plan-status">Planned · {linked ? (savedSources.length === 1 ? "from " + savedSources[0] : "no Job Issue yet") : "for stock"}</small>
              )}
              <DirectoryRecord name={draft.name || draft.items[0]?.description || "Production Order"}
                detail={savedSources.length > 1 ? (draft.sourceAllocations || []).map(source =>
                  `${source.reference}: ${source.quantity} ${draft.items.find(item => item.id === source.itemId)?.unit || ""}`).join(" · ")
                  : savedSources.length ? [savedSources[0], draft.workType].filter(Boolean).join(" · ") : "No linked Sales Order"}
                onClick={() => setPlanSummary(true)} />
              <h2>Planned items</h2>
              {grouped ? (
                <section className="production-plan-saved-item">
                  <DirectoryRecord name={[grouped.name, grouped.variant].filter(Boolean).join(" · ")}
                    detail={`${grouped.quantity} ${grouped.unit} · ${draft.items[0].instructions.sourceSnapshot?.code || "planned output"}`}
                    onClick={() => setPlanSummary(true)} />
                  <DirectoryRecord name="Instructions" detail={grouped.instructions} onClick={() => setPlanSummary(true)} />
                  <DirectoryRecord name="Reference files" detail="Photos and instructions" onClick={() => setPlanSummary(true)} />
                </section>
              ) : draft.items.map(row => {
                const showInstructions = () => setInstructions({id:row.id, text:row.instructions.text});
                return <section className="production-plan-saved-item" key={row.id}>
                  <DirectoryRecord name={row.description}
                    detail={`${row.quantity} ${row.unit} · ${row.instructions.sourceSnapshot?.code || (linked ? "planned item" : "planned output")}`}
                    disabled={blocked} onClick={() => {
                      if (readOnlyEdit) showInstructions();
                      else { setSelected({}); setView("form"); }
                    }} />
                  {linked && <DirectoryRecord name="Instructions" detail={row.instructions.text || "No additional instructions"} onClick={showInstructions} />}
                  <DirectoryRecord name={linked ? "Reference files" : "Instructions & reference files"}
                    detail={linked ? "Photos and instructions" : row.instructions.text || "Add or edit"} onClick={showInstructions} />
                </section>;
              })}
              {historyLoading ? (
                <p role="status">Loading linked work…</p>
              ) : null}
              {historyError ? <p role="alert">{historyError}</p> : null}
              {!historyLoading &&
              !historyError &&
              historyFor === draft.id &&
              !history.length ? (
                <p className="production-caption"><span>No Job Issue yet</span>. No stock has moved.</p>
              ) : null}
              {history.map((job) => (
                <Link
                  className="production-plan-context"
                  key={job.id}
                  href={`/production?job=${job.id}&entity=${entity}`}
                >
                  <div>
                    <span>{job.reference}</span>
                    <small>View ›</small>
                  </div>
                  <small>{job.status} · given out</small>
                </Link>
              ))}
              {historyNext !== null ? (
                <Button
                  disabled={historyLoading}
                  onClick={() => void moreHistory()}
                >
                  Earlier linked work
                </Button>
              ) : null}
              {history.length > 0 && <p className="production-caption">View linked Job Issues and Job Receipts for actual quantities.</p>}
            </>
          ) : null}
          {instructions && draft ? (
            <Sheet
              compact
              closeLabel="Close"
              className="production-selector-sheet"
              title="Photos & instructions"
              onClose={() => setInstructions(null)}
            >
              <div className="production-issue-sheet">
                {linked || readOnlyEdit || choices.length ? (
                  <>
                    <p>
                      {instructions.text || "No instruction text recorded."}
                    </p>
                    <p className="production-caption">
                      Original source and issued instructions are immutable.
                      Editing linked or already issued work requires its
                      approved revision workflow.
                    </p>
                  </>
                ) : (
                  <>
                    <label className="production-issue-field">
                      <span>Instructions</span>
                      <textarea
                        aria-label="Production instructions"
                        maxLength={10000}
                        value={instructions.text}
                        onChange={(event) =>
                          setInstructions({
                            ...instructions,
                            text: event.target.value,
                          })
                        }
                      />
                    </label>
                    <Button
                      variant="primary"
                      onClick={() => {
                        change((draft) => {
                          const row = draft.items.find(
                            (row) => row.id === instructions.id,
                          )!;
                          if (row.instructions.text !== instructions.text) {
                            row.instructions.text = instructions.text;
                            if (draft.revision) row.instructions.version++;
                          }
                        });
                        setInstructions(null);
                      }}
                    >
                      Save instructions
                    </Button>
                  </>
                )}
                {linked ? (
                  <ProductionSourceEvidence
                    entity={entity}
                    plan={draft.id}
                    item={draft.items.find(
                      (row) => row.id === instructions.id,
                    )!}
                  />
                ) : null}
                <ProductionPlanMedia
                  entity={entity}
                  order={draft.id}
                  item={instructions.id}
                  user={user}
                  ids={
                    draft.items.find((row) => row.id === instructions.id)
                      ?.instructions.attachmentIds || []
                  }
                  readOnly={blocked || readOnlyEdit || Boolean(choices.length)}
                  onAttach={(id) => {
                    const plan = structuredClone(draft),
                      row = plan.items.find(
                        (row) => row.id === instructions.id,
                      )!;
                    if (!row.instructions.attachmentIds.includes(id)) {
                      row.instructions.attachmentIds.push(id);
                      if (plan.revision) row.instructions.version++;
                    }
                    retain(plan);
                    setDraft(plan);
                  }}
                />
              </div>
            </Sheet>
          ) : null}
          {previewLine && (
            <Sheet title={previewLine.source.reference} onClose={() => setPreviewLine(null)}>
              <RecordIdentity name={previewLine.source.customer} detail={previewLine.line.name} />
              {previewLine.line.instructions && <p>{previewLine.line.instructions}</p>}
              {previewLine.source.neededBy && <p>Due {previewLine.source.neededBy}</p>}
              <Link href={previewLine.source.sourceKind === "visit" ? `/sales?visit=${previewLine.source.id}` : `/sales/orders?id=${previewLine.source.id}&entity=${entity}`}
                target="_blank" rel="noreferrer">View original Sales Order</Link>
            </Sheet>
          )}
          {planSummary && draft && (
            <Sheet title="Production Order details" onClose={() => setPlanSummary(false)}>
              <RecordIdentity name={draft.name || draft.reference} detail={[draft.workType, total(draft.items)].filter(Boolean).join(" · ")} />
              {(draft.sourceAllocations || []).map(source => (
                <DirectoryRecord key={source.orderId + ":" + source.lineId} name={source.reference}
                  detail={source.customer.name + " · " + source.quantity + " " + (draft.items.find(item => item.id === source.itemId)?.unit || "")}
                  href={`/sales/orders?id=${source.orderId}&entity=${entity}`} newTab />
              ))}
              {grouped && draft.items.map(row => {
                const source = draft.sourceAllocations?.find(allocation => allocation.itemId === row.id);
                return <DirectoryRecord key={row.id} name={[row.description, source?.reference].filter(Boolean).join(" · ")}
                  detail={row.instructions.text || "View reference files"} onClick={() => {
                    setPlanSummary(false);
                    setInstructions({id:row.id,text:row.instructions.text});
                  }} />;
              })}
              {context?.items.map(item => (
                <p key={item.itemId}>{draft.items.find(row => row.id === item.itemId)?.description}: {item.received} received · {item.remaining} {item.unit} remaining</p>
              ))}
            </Sheet>
          )}
          {sourceSheet ? (
            <Sheet
              compact
              closeLabel="Close"
              className="production-selector-sheet"
              title="Original Sales Order sources"
              onClose={() => setSourceSheet(false)}
            >
              <div className="production-issue-sheet">
                {choices.map((row, index) => (
                  <section key={key(row.source, row.line)}>
                    <strong>
                      {row.source.reference} · {row.source.customer}
                    </strong>
                    <p>
                      {row.line.name} · {row.quantity} {row.line.unit}
                    </p>
                    {grouped && draft && <>
                      <label className="production-issue-field">
                        <span>Planned quantity · {row.source.reference}</span>
                        <input type="number" min="0" max={row.line.quantity} step="any" aria-label={"Planned quantity for " + row.source.reference}
                          value={row.quantity} disabled={blocked} onChange={event => updateSourceQuantity(index, event.target.value)} />
                      </label>
                      <DirectoryRecord name="Instructions and reference files" detail={row.line.instructions || "View originals"}
                        onClick={() => {
                          setSourceSheet(false);
                          setInstructions({id:draft.items[index].id, text:draft.items[index].instructions.text});
                        }} />
                    </>}
                    <small>
                      Original revision {row.source.revision}; instruction
                      version {row.line.instructionVersion || 1}
                    </small>
                    <Link
                      href={row.source.sourceKind === "visit" ? `/sales?visit=${row.source.id}` : `/sales/orders?id=${row.source.id}&entity=${entity}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View original Sales Order
                    </Link>
                  </section>
                ))}
              </div>
            </Sheet>
          ) : null}
          {scan ? (
            <Scanner
              open
              onClose={() => setScan(null)}
              title={
                scan === "sources"
                  ? "Find Sales Order"
                  : "Find Production Order"
              }
              onScanValue={async (value) => {
                if (scan === "sources") setSourceQuery(value);
                else setQuery(value);
                setScan(null);
                return true;
              }}
            />
          ) : null}
        </ProductionTask>
      ) : null}
      {scan && view === "home" ? (
        <Scanner
          open
          onClose={() => setScan(null)}
          title="Find Production Order"
          onScanValue={async (value) => {
            setQuery(value);
            setScan(null);
            return true;
          }}
        />
      ) : null}
    </>
  );
}
