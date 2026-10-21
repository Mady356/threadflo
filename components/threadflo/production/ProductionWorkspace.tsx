"use client";
import { PassportButton } from '@/components/passport/PassportButton';
import { AskThreadfloLink } from '../intelligence/AskThreadfloLink';
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { SlipReview } from "./SlipReview";
import { ShareButton } from "@/components/share/ShareSheet";
import { jobSlipUrl, productionShareAdapter } from "@/lib/share/adapters/production";
import { ChevronLeft, Plus, Search, ScanLine } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  blankJob,
  repeatJob,
  meaningful,
  grouped,
  outstanding,
  heldStock,
  materialRemaining,
  payable,
  charges,
  type Job,
  type Stock,
  type Command,
} from "@/lib/production/workspace";
import { SRC } from "@/lib/threadflo/voucher-config";
import { Button, Sheet, Photo, SearchInput, money } from "../ui";
import { useProduction } from "./useProduction";
import {
  ReceiptEditor,
  HoldEditor,
  ReconciliationEditor,
  MoveEditor,
  AdditionalIssueEditor,
  FinalizeReceiptEditor,
} from "./ProductionEditors";
import "./production.css";
import "../workflows.css";
import { WorkflowBrand } from "../WorkflowBrand";
import { jobNextAction, jobScanQuery } from "@/lib/production/presentation";
import dynamic from "next/dynamic";
// Loaded when scanning starts; the dialog depends on the operational store.
const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then((m) => m.ProductCodeScannerDialog),
);
type SheetName =
  | "worker"
  | "items"
  | "output"
  | "instructions"
  | "rate"
  | "receivePicker"
  | "receive"
  | "finalize"
  | "holds"
  | "reconcile"
  | "move"
  | "history"
  | "sent"
  | "next"
  | "options"
  | "additional"
  | "transfer"
  | null;
export function ProductionWorkspace({
  entry = "overview",
}: {
  entry?: "overview" | "new" | "receive" | "move";
}) {
  const router = useRouter(),
    auth = useAuth(),
    workspace = useWorkspaceBootstrap(),
    params = useSearchParams(),
    entity = params.get("entity") || workspace.data?.activeEntityId || "";
  const [transfer, setTransfer] = useState<any>(null);
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("Active"),
    [page, setPage] = useState(1);
  const homeQuery = useMemo(() => ({ query, filter, page }), [query, filter, page]);
  const api = useProduction(entity, auth.user?.id || "", homeQuery),
    [job, setJob] = useState<Job | null>(null),
    [sheet, setSheet] = useState<SheetName>(null),
    [search, setSearch] = useState(""),
    [notice, setNotice] = useState(""),
    [scan, setScan] = useState(false),
    [draftsOpen, setDraftsOpen] = useState(false);
  const loadProduction = api.load, searchProduction = api.search;
  const [workerName, setWorkerName] = useState(""),
    [workerPhone, setWorkerPhone] = useState(""),
    [workerStep, setWorkerStep] = useState("");
  const latest = useRef(job);
  latest.current = job;
  const saved = useRef(""),
    boot = useRef(""),
    root = useRef<HTMLElement>(null),
    sheetOpen = useRef(false),
    [dirty, setDirty] = useState(false);
  const data = api.data,
    locked = api.busy || api.uncertain;
  const scope = `${auth.user?.id}:${entity}`;
  useEffect(() => {
    setJob(null);
    setDirty(false);
    setSheet(null);
    saved.current = "";
  }, [scope]);
  useEffect(() => {
    if (api.recovered?.job) {
      const j = api.recovered.job as Job;
      setJob(j);
      setDirty(false);
      saved.current = JSON.stringify(j);
      setNotice("Original operation confirmed saved.");
      setSheet(null);
    }
  }, [api.recovered]);
  const worker = (id: string) =>
    data?.workers.find((w) => w.id === id)?.name || "Choose worker";
  const location = (id: string) =>
    data?.locations.find((l) => l.id === id)?.name || "Choose location";
  const image = (pid: string) =>
    data?.products.find((p) => p.id === pid)?.metadata?.thumbnail_url || null;
  const nextStepOpening = useRef(false);
  const closingHistory = useRef(false),
    queuedSheet = useRef<SheetName>(null);
  function openSheet(next: SheetName) {
    if (next === "next") nextStepOpening.current = false;
    setSearch("");
    if (closingHistory.current) {
      queuedSheet.current = next;
      return;
    }
    setSheet(next);
  }
  function selectJob(j: Job, next: SheetName = null, fetchDetail = true) {
    setJob(structuredClone(j));
    saved.current = JSON.stringify(j);
    setDirty(false);
    window.history.replaceState(window.history.state, "", `/production?job=${encodeURIComponent(j.id)}&entity=${encodeURIComponent(j.entity)}`);
    openSheet(fetchDetail ? null : next);
    if (fetchDetail) void api.load(j.id).then((detail: any) => {
      if (latest.current?.id === j.id && detail.job && latest.current.revision <= detail.job.revision && JSON.stringify(latest.current) === saved.current) {
        setJob(detail.job);
        saved.current = JSON.stringify(detail.job);
        openSheet(next);
      }
    }).catch(e => setNotice(e.message));
  }
  function newJob(parent?: Job) {
    const next = parent
      ? repeatJob(parent, crypto.randomUUID(), new Date().toISOString())
      : blankJob(crypto.randomUUID(), entity, new Date().toISOString());
    next.receiptMode = "single";
    if (!parent && entry === "new" && data) {
      const ids = (params.get("stocks") || "").split(",").filter(Boolean),
        pid = params.get("product");
      const candidates = data.stocks.filter(
        (s) =>
          s.quantity > 0 &&
          s.status === "in_stock" &&
          (ids.includes(s.id) || (!ids.length && pid === s.product_id)),
      );
      const selected = ids.length
        ? candidates
        : candidates.length === 1
          ? candidates
          : [];
      if (selected.length) {
        next.source = selected[0].location_id;
        next.inputs = selected.map((s) => {
          const p = data.products.find((p) => p.id === s.product_id);
          return {
            id: crypto.randomUUID(),
            stockId: s.id,
            productId: s.product_id,
            name: p?.title || s.sku,
            code: s.sku,
            unit: s.metadata.unit || "pcs",
            quantity: 1,
            used: 0,
            unused: 0,
            scrap: 0,
            loss: 0,
          };
        });
      }
    }
    setJob(next);
    window.history.replaceState(window.history.state, "", `/production?job=${encodeURIComponent(next.id)}&entity=${encodeURIComponent(entity)}`);
    saved.current = JSON.stringify(next);
    setDirty(Boolean(parent) || meaningful(next));
    setSheet(null);
    setNotice("");
  }
  const entryActions = useRef({ params, entry, newJob, selectJob });
  entryActions.current = { params, entry, newJob, selectJob };
  useEffect(() => {
    const { params, entry, newJob, selectJob } = entryActions.current;
    if (!data || boot.current === scope) return;
    boot.current = scope;
    const wanted = params.get("job");
    if (wanted) {
      const found = data.jobs.find((j) => j.id === wanted);
      if (found) selectJob(found, entry === "receive" ? "receive" : null);
      else void loadProduction(wanted).then((detail: any) => {
        if (detail.job) selectJob(detail.job, entry === "receive" ? "receive" : null, false);
      }).catch(() => undefined);
    } else if (entry === "new") newJob();
    else if (entry === "receive") setSheet("receivePicker");
    else if (entry === "move") setSheet("move");
  }, [data, scope, loadProduction]); // Entry is consumed once, never resets edited work on refresh.
  useEffect(() => {
    if (!sheet || sheetOpen.current) return;
    sheetOpen.current = true;
    window.history.pushState(
      { ...window.history.state, productionSheet: true },
      "",
      window.location.href,
    );
  }, [sheet]);
  useEffect(() => {
    if (!sheet) return;
    const timer = window.setTimeout(() => {
      const q = search.trim();
      if (sheet === "worker") void searchProduction("workers", { q }).catch((e) => setNotice(e.message));
      else if (sheet === "output") void searchProduction("products", { q }).catch((e) => setNotice(e.message));
      else if (["items", "additional", "move"].includes(sheet))
        void searchProduction("stock", {
          q,
          mode: sheet === "move" ? "move" : "available",
          ...(sheet === "items" && job?.source ? { location: job.source } : {}),
        }).catch((e) => setNotice(e.message));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [sheet, search, job?.source, searchProduction]);
  useEffect(() => {
    const pop = () => {
      if (closingHistory.current) {
        closingHistory.current = false;
        const next = queuedSheet.current;
        queuedSheet.current = null;
        setSheet(next);
        return;
      }
      sheetOpen.current = false;
      setSheet(null);
    };
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("popstate", pop);
    };
  }, []);
  function closeSheet() {
    setSheet(null);
    if (sheetOpen.current) {
      sheetOpen.current = false;
      closingHistory.current = true;
      window.history.back();
    }
  }
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty || api.uncertain) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, api.uncertain]);
  function edit(fn: (j: Job) => void) {
    if (locked) return;
    setJob((old) => {
      if (!old) return old;
      const j = structuredClone(old);
      fn(j);
      return j;
    });
    setDirty(true);
  }
  async function saveDraft() {
    const snapshot = latest.current;
    if (
      !snapshot ||
      snapshot.status !== "draft" ||
      !meaningful(snapshot) ||
      JSON.stringify(snapshot) === saved.current
    )
      return snapshot;
    const result = await api.command({
      id: snapshot.id,
      revision: snapshot.revision,
      operationId: crypto.randomUUID(),
      action: "save",
      document: snapshot,
      payload: {},
    });
    if (result?.job) {
      const next = result.job as Job;
      saved.current = JSON.stringify(next);
      setJob((current) => {
        if (!current || current.id !== snapshot.id) return current;
        if (JSON.stringify(current) === JSON.stringify(snapshot)) {
          setDirty(false);
          return next;
        }
        return { ...current, revision: next.revision };
      });
      return next;
    }
    return null;
  }
  const saveDraftRef = useRef(saveDraft);
  saveDraftRef.current = saveDraft;
  useEffect(() => {
    if (
      !dirty ||
      locked ||
      api.error ||
      job?.status !== "draft" ||
      !meaningful(job)
    )
      return;
    const timer = setTimeout(() => void saveDraftRef.current(), 900);
    return () => clearTimeout(timer);
  }, [job, dirty, locked, api.error]);
  useEffect(() => {
    if (api.uncertain || !job || dirty) return;
    const remote = data?.jobs.find((j) => j.id === job.id);
    if (remote && remote.revision > job.revision) {
      setJob(remote);
      saved.current = JSON.stringify(remote);
    }
  }, [data, api.uncertain, dirty, job]);
  async function run(
    action: Command["action"],
    payload: Record<string, any> = {},
  ) {
    let current = latest.current;
    if (action === "issue") {
      current = await saveDraft();
      if (!current) return false;
    }
    if (!current && action !== "move") return false;
    const result = await api.command({
      id: current?.id || crypto.randomUUID(),
      revision: current?.revision || 0,
      operationId: crypto.randomUUID(),
      action,
      payload,
    });
    if (result) {
      if (action === "discard") {
        setJob(null);
        setDirty(false);
        setNotice(
          "Draft discarded. Historical stock and worker records are unchanged.",
        );
        closeSheet();
        return true;
      }
      if (result.job) {
        selectJob(result.job, null, false);
        setNotice(
          action === "issue"
            ? "Goods sent. Issue recorded."
            : action === "receive"
              ? "Receipt recorded."
              : action === "accept"
                ? "Held quantity accepted."
                : action === "loss"
                  ? "Loss review requested. Stock and payments are unchanged."
                  : `${action.replaceAll("_", " ")} recorded.`,
        );
      } else setNotice("Move recorded. Condition and identity preserved.");
      closeSheet();
      return true;
    }
    return false;
  }
  async function back() {
    if (sheet) {
      closeSheet();
      return;
    }
    if (job?.status === "draft" && dirty && !(await saveDraft())) return;
    if (api.uncertain) return;
    setJob(null);
    setDirty(false);
    window.history.replaceState(window.history.state, "", "/production");
    void api.load();
  }
  useEffect(() => {
    const navigate = async (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.button !== 0
      )
        return;
      const link = (e.target as Element)?.closest?.("a");
      if (!link || link.target === "_blank" || !link.href) return;
      const url = new URL(link.href);
      if (url.origin !== locationOrigin() || (!dirty && !api.uncertain)) return;
      e.preventDefault();
      e.stopPropagation();
      if (api.uncertain) {
        setNotice(
          "Check the pending save before leaving. The original operation is retained.",
        );
        return;
      }
      if (job?.status === "draft" && (await saveDraftRef.current()))
        router.push(url.pathname + url.search);
    };
    document.addEventListener("click", navigate, true);
    return () => document.removeEventListener("click", navigate, true);
  }, [dirty, api.uncertain, job, router]);
  function locationOrigin() {
    return window.location.origin;
  }
  function addStock(s: Stock) {
    if (!job) return;
    edit((j) => {
      if (j.inputs.some((l) => l.stockId === s.id)) return;
      const p = data!.products.find((v) => v.id === s.product_id);
      j.inputs.push({
        id: crypto.randomUUID(),
        stockId: s.id,
        productId: s.product_id,
        name: p?.title || s.sku,
        code: p?.business_product_code || s.sku,
        unit: s.metadata.unit || "pcs",
        quantity: 1,
        used: 0,
        unused: 0,
        scrap: 0,
        loss: 0,
      });
    });
  }
  if (!data)
    return (
      <section className="pr-workspace">
        <header className="pr-header"><h1>Production</h1><Button variant="primary" onClick={() => newJob()}><Plus/>New job</Button></header>
        <div className="pr-search-row">
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
            placeholder="Search job no., worker or item"
          />
        </div>
        <div className="pr-tabs" aria-hidden="true">
          {["Active", "Overdue", "Completed"].map((label) => <span key={label}>{label}</span>)}
        </div>
        <p role="status">{api.status || "Loading authorised jobs and locations…"}</p>
        {api.error ? (
          <div className="pr-warning" role="alert">
            {api.error}
            <Button onClick={() => void api.load().catch(() => undefined)}>
              Try again
            </Button>
          </div>
        ) : <div className="pr-card" aria-hidden="true">Loading authorised jobs…</div>}
      </section>
    );
  const jobs = data.jobs.filter(
      (j) => j.status !== "draft" && j.status !== "discarded",
    ),
    drafts = data.jobs.filter((j) => j.status === "draft" && meaningful(j));
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const overdue = (j: Job) =>
    j.status !== "completed" && Boolean(j.due) && j.due < today;
  const filtered = jobs.filter(
    (j) =>
      (filter === "Completed"
        ? j.status === "completed"
        : j.status !== "completed") &&
      (filter !== "Overdue" || overdue(j)) &&
      [
        j.reference,
        worker(j.worker),
        j.process,
        ...j.inputs.flatMap((l) => [l.name, l.code]),
        ...j.outputs.flatMap((l) => [l.name, l.code]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const out = job ? outstanding(job) : [],
    held = job ? heldStock(job, data.stocks) : [],
    rework = job
      ? data.stocks.filter(
          (s) =>
            s.metadata.productionJob === job.id &&
            s.metadata.rework &&
            s.quantity > 0 &&
            s.status === "in_production",
        )
      : [];
  const outAny = out.some((o) => o.quantity > 0),
    draft = job?.status === "draft";
  const summary = (j: Job) =>
    j.mode === "same"
      ? `${grouped(outstanding(j))} with ${worker(j.worker)}`
      : `${grouped(outstanding(j))} still expected`;
  const input = (
    label: string,
    value: string | number,
    change: (s: string) => void,
    type = "text",
  ) => (
    <label className="pr-field">
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => change(e.target.value)}
        disabled={locked}
      />
    </label>
  );
  const locationSelect = (value: string, change: (s: string) => void) => (
    <select
      aria-label="Source location"
      value={value}
      onChange={(e) => change(e.target.value)}
      disabled={locked}
    >
      <option value="">Choose location</option>
      {data.locations.map((l) => (
        <option key={l.id} value={l.id}>
          {data.entities.find((e) => e.id === l.company_entity_id)?.name} ·{" "}
          {l.name}
        </option>
      ))}
    </select>
  );
  const titles: Record<string, string> = {
    worker: "Choose worker",
    items: "Items to send",
    output: "Expected back",
    instructions: "Instructions",
    rate: "Rate and charges",
    receivePicker: "Receive a delivery",
    receive: "Receive items",
    finalize: "Finalize received costs",
    holds: "Review held item",
    reconcile: "Reconcile materials",
    move: "Move stock",
    history: "All history",
    sent: "Sent",
    next: "Prepare next step",
    options: "Job options",
    additional: "Send additional materials",
    transfer: "Recorded stock move",
  };
  return (
    <section className="pr-workspace" ref={root}>
      <WorkflowBrand entity={entity} disabled={locked||dirty} onChange={value=>router.push(`/production?entity=${encodeURIComponent(value)}`)}/>
      <header className="pr-header">
        {job ? (
          <button aria-label="Back to Production" onClick={() => void back()}>
            <ChevronLeft />
          </button>
        ) : null}
        <div>
          <h1 className={job && !draft ? "pr-reference" : undefined}>
            {job ? (draft ? "New job" : job.reference) : "Production"}
          </h1>
          <small>
            {draft
              ? dirty
                ? api.status || "Unsaved changes"
                : api.status || "Draft"
              : data.entities.find((e) => e.id === entity)?.name}
          </small>
        </div>
        {!job ? <Button variant="primary" onClick={() => newJob()}><Plus/>New job</Button> : null}
        {job && !draft ? <ShareButton className="sh-icon" label="Share job" adapter={() => productionShareAdapter(job, worker(job.worker))} /> : null}
        {job && !draft ? <AskThreadfloLink id={job.id} kind="job"/> : null}
        {job ? (
          <button aria-label="Job options" onClick={() => openSheet("options")}>
            ···
          </button>
        ) : null}
      </header>
      {notice ? (
        <p className="pr-success" role="status">
          {notice}
        </p>
      ) : null}
      {job?.receiptMode === "single" && job.receiptId && !job.finalizedAt ? <section className="pr-card">
        <h3>Received · awaiting final costs</h3>
        <p>These outputs cannot be sold or issued to another job yet. Finalization releases the same received stock; it does not create another receipt.</p>
        <Button disabled={locked} onClick={() => openSheet("finalize")}>Review and finalize costs</Button>
      </section> : null}
      {api.error || api.uncertain ? (
        <div className="pr-warning" role="alert">
          <p>{api.error}</p>
          {!api.uncertain && draft ? (
            <Button disabled={api.busy} onClick={() => void saveDraft()}>
              Try saving draft again
            </Button>
          ) : null}
          {api.uncertain ? (
            <>
              <Button disabled={api.busy} onClick={() => void api.check()}>
                Check save status
              </Button>
              <Button disabled={api.busy} onClick={() => void api.retry()}>
                Retry identical request
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {!job ? (
        <>
          <div className="pr-search-row">
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Search job no., worker or item"
            />
            <Button
              aria-label="Scan job slip or item code"
              onClick={() => setScan(true)}
            >
              <ScanLine />
            </Button>
          </div>
          {drafts.length ? (
            <div className="pr-drafts">
              <span>
                Draft · {worker(drafts[0].worker)} · {drafts[0].inputs.length}{" "}
                lines
              </span>
              <button onClick={() => selectJob(drafts[0])}>Resume</button>
              {drafts.length > 1 ? (
                <button onClick={() => setDraftsOpen(!draftsOpen)}>
                  +{drafts.length - 1} more
                </button>
              ) : null}
              {draftsOpen
                ? drafts.slice(1).map((d) => (
                    <button key={d.id} onClick={() => selectJob(d)}>
                      {worker(d.worker)} · {d.reference}
                    </button>
                  ))
                : null}
            </div>
          ) : null}
          <div className="pr-tabs">
            {["Active", "Overdue", "Completed"].map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  setPage(1);
                }}
              >
                {f}{" "}
                {data.counts?.[f] ?? 0}
              </button>
            ))}
          </div>
          {!filtered.length ? (
            <div className="pr-empty">
              <h2>
                {query
                  ? `No jobs match “${query}”`
                  : filter === "Completed"
                    ? "No completed jobs"
                    : "No jobs underway"}
              </h2>
              <p>
                {query
                  ? "Try a job no., worker name or item code."
                  : "Jobs you send to workers show here with what is still out."}
              </p>
              {query ? (
                <Button onClick={() => setQuery("")}>Clear search</Button>
              ) : null}
            </div>
          ) : (
            filtered.slice(0, page * 20).map((j) => (
              <article className="pr-job-row" key={j.id}>
                <button className="pr-job-open" onClick={() => selectJob(j)}>
                  <Photo src={image(j.inputs[0]?.productId)} />
                  <span>
                    <strong>
                      {worker(j.worker)} · {j.process}
                    </strong>
                    <small>
                      {j.inputs[0]?.name} · {j.reference}
                    </small>
                    <b>
                      {j.status === "completed"
                        ? "Production complete"
                        : summary(j)}
                    </b>
                    <small>{grouped(j.inputs)} sent · {grouped(j.outputs.map(o => ({ ...o, quantity: o.returned })))} received</small>
                    <small>
                      {j.due
                        ? `${overdue(j) ? "Overdue · " : ""}Due ${j.due}`
                        : "No date set"}
                    </small>
                  </span>
                </button>
                  <Button
                    variant="primary"
                    onClick={() =>
                      selectJob(j, jobNextAction(j, data.stocks).sheet)
                    }
                  >
                    {jobNextAction(j, data.stocks).label}
                  </Button>
              </article>
            ))
          )}
          {data.nextCursor ? (
            <Button onClick={() => setPage((p) => p + 1)}>Load more</Button>
          ) : null}
          {entry === "move" && data.moves?.length ? (
            <details>
              <summary>Recent stock moves</summary>
              {data.moves.slice(0, 20).map((m) => (
                <button
                  key={m.operationId}
                  className="pr-summary"
                  onClick={() => {
                    setTransfer(m);
                    openSheet("transfer");
                  }}
                >
                  <span>
                    Move {m.operationId.slice(0, 8)}
                    <small>
                      {m.recordedAt.slice(0, 10)} ·{" "}
                      {location(m.event.payload.from)} →{" "}
                      {location(m.event.payload.to)}
                    </small>
                  </span>
                  View
                </button>
              ))}
            </details>
          ) : null}
          {data.legacy.length ? (
            <details>
              <summary>{data.legacy.length} earlier job records</summary>
              <p>Historical condition/custody precision is unchanged.</p>
              {data.legacy.map((j) => (
                <p key={j.id}>
                  <Link href={`/production/passport/${j.product_id || j.id}`}>
                    {j.stage} · {j.id.slice(0, 8)}
                  </Link>
                </p>
              ))}
            </details>
          ) : null}
        </>
      ) : draft ? (
        <fieldset disabled={locked} className="pr-draft">
          <h3>Who and what work</h3>
          <label className="pr-field">
            Worker
            <button
              aria-label="Worker"
              className="pr-select"
              onClick={() => openSheet("worker")}
            >
              {worker(job.worker)} <span>⌄</span>
            </button>
          </label>
          <label className="pr-field">
            Production step
            <select
              value={job.process}
              onChange={(e) =>
                edit((j) => {
                  j.process = e.target.value;
                })
              }
            >
              <option value="">Choose work type</option>
              {SRC.stages.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <div className="pr-section-title">
            <h3>Items to send</h3>
            <span>
              from{" "}
              {locationSelect(job.source, (v) =>
                edit((j) => {
                  j.source = v;
                }),
              )}
            </span>
          </div>
          <Button onClick={() => openSheet("items")}>
            <Search />
            Search or scan items
          </Button>
          {job.inputs.map((m) => {
            const stock = data.stocks.find(
              (s) => s.id === m.stockId && s.location_id === job.source,
            );
            return (
              <div className="pr-line" key={m.id}>
                <Photo src={image(m.productId)} />
                <div>
                  <b>{m.name}</b>
                  <small>
                    {m.code} · {m.unit}
                  </small>
                  <small className={!stock ? "pr-danger" : ""}>
                    {stock
                      ? `${stock.quantity} recorded here`
                      : "Unavailable at selected source"}
                  </small>
                </div>
                {input(
                  `Quantity ${m.name}`,
                  m.quantity,
                  (v) =>
                    edit((j) => {
                      j.inputs.find((x) => x.id === m.id)!.quantity = Number(v);
                    }),
                  "number",
                )}
                <button
                  aria-label={`Remove ${m.name}`}
                  onClick={() =>
                    edit((j) => {
                      j.inputs = j.inputs.filter((x) => x.id !== m.id);
                    })
                  }
                >
                  ×
                </button>
              </div>
            );
          })}
          <p className="pr-total">
            {job.inputs.length} lines <b>{grouped(job.inputs)}</b>
          </p>
          <button className="pr-summary" onClick={() => openSheet("output")}>
            <span>
              <small>Expected back</small>
              {job.mode === "same"
                ? `Same ${grouped(job.inputs)}`
                : grouped(job.outputs)}
            </span>
            <b>Change</b>
          </button>
          {input(
            "Due",
            job.due,
            (v) =>
              edit((j) => {
                j.due = v;
              }),
            "date",
          )}
          {job.due ? (
            <button
              onClick={() =>
                edit((j) => {
                  j.due = "";
                })
              }
            >
              Remove date
            </button>
          ) : null}
          <button
            className="pr-summary"
            onClick={() => openSheet("instructions")}
          >
            <span>
              <small>Instructions</small>
              {job.instructions || "Add instructions"} · {job.references.length}{" "}
              references
            </span>
            <b>Edit</b>
          </button>
          <button className="pr-summary" onClick={() => openSheet("rate")}>
            <span>
              <small>Rate</small>
              {job.rate.status === "to_agree"
                ? "To agree"
                : `${money(job.rate.rate!)} ${job.rate.basis === "accepted" ? "per accepted unit" : "fixed job"} · Agreed`}
            </span>
            <b>Edit</b>
          </button>
          <details>
            <summary>Other details</summary>
            {input("External reference / notes", job.notes, (v) =>
              edit((j) => {
                j.notes = v;
              }),
            )}
          </details>
          <footer className="pr-footer">
            <small>
              {worker(job.worker)} · {job.process || "Choose work"} ·{" "}
              {grouped(job.inputs)} from {location(job.source)}
            </small>
            <Button
              variant="primary"
              disabled={locked}
              onClick={() => void run("issue")}
            >
              Record {grouped(job.inputs)} sent
            </Button>
          </footer>
        </fieldset>
      ) : (
        <>
          <div className="pr-identity">
            <Photo src={image(job.inputs[0]?.productId)} />
            <div>
              <b>
                {worker(job.worker)} · {job.process}
              </b>
              <small>{job.inputs.map((l) => l.name).join(" · ")}</small>
              {job.inputs.map(l=><PassportButton key={l.id} productId={l.productId}>{l.name} · Product detail</PassportButton>)}
            </div>
            <span className={held.length ? "pr-badge amber" : "pr-badge"}>
              {job.status === "completed"
                ? "Production complete"
                : held.length
                  ? "Held items"
                  : "In progress"}
            </span>
          </div>
          <h2>
            {outAny
              ? summary(job)
              : held.length
                ? `${grouped(held.map((s) => ({ quantity: s.quantity, unit: s.metadata.unit || "pcs" })))} held for review`
                : rework.length
                  ? "Rework outstanding"
                  : job.status === "completed"
                    ? job.outputs.some((o) => o.lost)
                      ? "Complete with recorded loss"
                      : `All ${grouped(job.outputs.map((o) => ({ ...o, quantity: o.accepted })))} accepted`
                    : "Materials need reconciliation"}
          </h2>
          <p>
            {job.mode === "same"
              ? `${grouped(job.inputs)} sent`
              : `${grouped(job.outputs)} expected`}{" "}
            ·{" "}
            {grouped(job.outputs.map((o) => ({ ...o, quantity: o.returned })))}{" "}
            returned
          </p>
          <p>
            {grouped(job.outputs.map((o) => ({ ...o, quantity: o.accepted })))}{" "}
            accepted
          </p>
          <small>
            {job.completedAt
              ? `Finished ${job.completedAt.slice(0, 10)} · due was ${job.due || "not set"}`
              : job.due
                ? `Due ${job.due}`
                : "No date set"}
          </small>
          {held.length && outAny ? (
            <div className="pr-warning">
              <span>
                {grouped(
                  held.map((s) => ({
                    quantity: s.quantity,
                    unit: s.metadata.unit || "pcs",
                  })),
                )}{" "}
                held
              </span>
              <Button onClick={() => openSheet("holds")}>Review</Button>
            </div>
          ) : null}
          <Button
            variant="primary"
            onClick={() =>
              openSheet(
                outAny
                  ? "receive"
                  : held.length
                    ? "holds"
                    : rework.length
                      ? "holds"
                      : job.status !== "completed"
                        ? "reconcile"
                        : "next",
              )
            }
          >
            {outAny
              ? "Receive items"
              : held.length
                ? "Review held item"
                : rework.length
                  ? "Receive rework"
                  : job.status !== "completed"
                    ? "Reconcile materials"
                    : "Prepare next step"}
          </Button>
          <button className="pr-summary" onClick={() => openSheet("sent")}>
            <span>
              <small>Sent</small>
              {grouped(job.inputs)} · from {location(job.source)}
            </span>
            <span>›</span>
          </button>
          <div className="pr-summary">
            <span>
              <small>Expected back</small>
              {job.mode === "same" ? "Same " : ""}
              {grouped(job.outputs)}
            </span>
          </div>
          <button
            className="pr-summary"
            onClick={() => openSheet("instructions")}
          >
            <span>
              <small>Instructions</small>
              {job.instructions || "No instructions"} · {job.references.length}{" "}
              references
            </span>
            <span>›</span>
          </button>
          {job.mode === "different" ? (
            <div className="pr-section">
              <h3>Materials sent</h3>
              {job.inputs.map((m) => (
                <p key={m.id}>
                  <b>{m.name}</b> · {m.quantity} {m.unit}
                  <small>
                    {m.used + m.unused + m.scrap + m.loss === 0
                      ? "Not reconciled"
                      : `${materialRemaining(m)} ${m.unit} remaining`}
                  </small>
                </p>
              ))}
              <Button onClick={() => openSheet("reconcile")}>
                Reconcile materials
              </Button>
              <Button onClick={() => openSheet("next")}>
                Prepare next step
              </Button>
            </div>
          ) : null}
          <div className="pr-summary pr-slip">
            <span>
              <small>Job slip · revision {job.revision}</small>
              For the job worker: work, quantities, instructions and rate
            </span>
            <span className="pr-slip-actions">
              <a className="tf-button" href={jobSlipUrl(job)} target="_blank" rel="noreferrer">View PDF</a>
              <PrintDocumentButton source="production_job" id={job.id} entity={job.entity} />
              <ShareButton adapter={() => productionShareAdapter(job, worker(job.worker))} />
            </span>
          </div>
          <button className="pr-summary" onClick={() => openSheet("rate")}>
            <span>
              <small>Rate and charges</small>
              {charges(job) === null
                ? "To agree"
                : `${money(charges(job)!)} recognised · ${money(job.paid)} paid · ${money(payable(job)!)} due under agreement`}
            </span>
            <span>›</span>
          </button>
          <button className="pr-summary" onClick={() => openSheet("history")}>
            <span>
              <small>History · latest</small>
              {data.events.filter((e) => e.event_type !== "save").at(-1)
                ?.event_type || "Open recorded history"}
            </span>
            <span>All ›</span>
          </button>
        </>
      )}
      {sheet && !scan ? (
        <Sheet title={titles[sheet]} onClose={closeSheet}>
          <div className="pr-sheet-content">
            {api.error ? (
              <p className="pr-warning" role="alert">
                {api.error}
              </p>
            ) : null}
            {api.error && !api.uncertain ? (
              <Button
                disabled={api.busy}
                onClick={() =>
                  void api.load(job?.id).catch((e) => setNotice(e.message))
                }
              >
                Refresh job and availability — keep entered quantities
              </Button>
            ) : null}
            {api.uncertain ? (
              <div className="pr-warning">
                <Button disabled={api.busy} onClick={() => void api.check()}>
                  Check save status
                </Button>
                <Button disabled={api.busy} onClick={() => void api.retry()}>
                  Retry identical request
                </Button>
              </div>
            ) : null}
            {sheet === "transfer" && transfer ? (
              <>
                <p>
                  Move {transfer.operationId.slice(0, 8)} ·{" "}
                  {transfer.recordedAt}
                </p>
                <p>
                  {location(transfer.event.payload.from)} →{" "}
                  {location(transfer.event.payload.to)}
                </p>
                {transfer.event.payload.lines.map((l: any) => {
                  const s = data.stocks.find((s) => s.id === l.stockId);
                  return (
                    <p key={l.stockId}>
                      {l.name ||
                        data.products.find((p) => p.id === s?.product_id)
                          ?.title ||
                        l.stockId}{" "}
                      · {l.quantity} {l.unit || s?.metadata.unit || ""} ·{" "}
                      {l.condition || s?.metadata.condition || s?.status}
                    </p>
                  );
                })}
                <p>
                  {transfer.event.payload.carrier} ·{" "}
                  {transfer.event.payload.packages} packages ·{" "}
                  {transfer.event.payload.reference}
                </p>
                <p>{transfer.event.payload.note}</p>
                <Link
                  className="tf-button"
                  target="_blank"
                  href={`/print/production/${transfer.operationId}?entity=${entity}&operation=${transfer.operationId}`}
                >
                  Print transfer note
                </Link>
              </>
            ) : null}
            {sheet === "receivePicker" ? (
              <>
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Worker, job no. or item"
                />
                {data.workers.map((w) => {
                  const list = jobs.filter(
                    (j) =>
                      j.worker === w.id &&
                      (outstanding(j).some((o) => o.quantity > 0) ||
                        data.stocks.some(
                          (s) =>
                            s.metadata.productionJob === j.id &&
                            s.metadata.rework &&
                            s.quantity > 0,
                        )) &&
                      [
                        j.reference,
                        w.name,
                        ...j.inputs.map((m) => m.name),
                        ...j.outputs.map((o) => o.name),
                      ]
                        .join(" ")
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                  );
                  return list.length ? (
                    <section key={w.id}>
                      <h3>{w.name}</h3>
                      {list.map((j) => (
                        <button
                          className="pr-summary"
                          key={j.id}
                          onClick={() =>
                            selectJob(
                              j,
                              outstanding(j).some((o) => o.quantity > 0)
                                ? "receive"
                                : "holds",
                            )
                          }
                        >
                          <span>
                            <b>
                              {j.reference} · {j.inputs[0]?.name}
                            </b>
                            <small>
                              {summary(j)} · {j.due || "No date set"}
                            </small>
                          </span>
                          ›
                        </button>
                      ))}
                    </section>
                  ) : null;
                })}
                <p className="pr-muted">Choosing a job records nothing.</p>
              </>
            ) : null}
            {sheet === "worker" && job ? (
              <>
                <SearchInput
                  value={search}
                  onChange={(v) => {
                    setSearch(v);
                    setWorkerName(v);
                  }}
                  placeholder="Worker name or mobile"
                />
                {data.workers
                  .filter((w) =>
                    `${w.name} ${w.phone || ""}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .sort((a, b) => {
                    const recent = Array.from(
                      new Set(data.jobs.map((j) => j.worker)),
                    ).slice(0, 5);
                    const rank = (id: string) =>
                      recent.includes(id) ? recent.indexOf(id) : 999;
                    return (
                      rank(a.id) - rank(b.id) || a.name.localeCompare(b.name)
                    );
                  })
                  .map((w) => (
                    <button
                      className="pr-summary"
                      key={w.id}
                      onClick={() => {
                        edit((j) => {
                          j.worker = w.id;
                        });
                        closeSheet();
                      }}
                    >
                      <span>
                        {w.name}
                        <small>{w.phone || "No mobile recorded"}</small>
                        {Array.from(new Set(data.jobs.map((j) => j.worker)))
                          .slice(0, 5)
                          .includes(w.id) ? (
                          <small>Recent job worker</small>
                        ) : null}
                      </span>
                      {job.worker === w.id ? "Selected" : "›"}
                    </button>
                  ))}
                {search &&
                !data.workers.some((w) =>
                  `${w.name} ${w.phone || ""}`
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                ) ? (
                  <div className="pr-card">
                    <h3>New worker</h3>
                    {input("Name", workerName, setWorkerName)}
                    {input("Phone", workerPhone, setWorkerPhone, "tel")}
                    {input(
                      "Type of work",
                      workerStep,
                      setWorkerStep,
                    )}
                    <Button
                      disabled={locked || workerName.trim().length < 2 || !/^[+\d ()-]{7,24}$/.test(workerPhone.trim()) || workerPhone.replace(/\D/g, "").length < 7 || workerStep.trim().length < 2}
                      onClick={async () => {
                        const result = await api.command({
                          id: crypto.randomUUID(),
                          operationId: crypto.randomUUID(),
                          revision: 0,
                          action: "worker",
                          payload: {
                            name: workerName,
                            phone: workerPhone,
                            workType: workerStep,
                          },
                        });
                        if (result?.worker) {
                          setJob((j) =>
                            j ? { ...j, worker: result.worker.id } : j,
                          );
                          setDirty(true);
                          closeSheet();
                        }
                      }}
                    >
                      Create and select
                    </Button>
                  </div>
                ) : null}
              </>
            ) : null}
            {(sheet === "items" || sheet === "next") && job ? (
              <>
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search item name or code"
                />
                <Button onClick={() => setScan(true)}>
                  <ScanLine />
                  Scan known inventory code
                </Button>
                {data.stocks
                  .filter(
                    (s) =>
                      s.quantity > 0 &&
                      s.status === "in_stock" &&
                      !s.metadata.condition &&
                      !s.metadata.reservation &&
                      (sheet === "next"
                        ? s.metadata.productionJob === job.id
                        : s.location_id === job.source),
                  )
                  .filter((s) => {
                    const p = data.products.find((p) => p.id === s.product_id);
                    return `${p?.title} ${p?.business_product_code} ${s.sku} ${s.barcode}`
                      .toLowerCase()
                      .includes(search.toLowerCase());
                  })
                  .map((s) => (
                    <button
                      className="pr-summary"
                      key={s.id}
                      disabled={locked}
                      onClick={() => {
                        if (sheet === "next") {
                          if (nextStepOpening.current) return;
                          nextStepOpening.current = true;
                          const existing = data.jobs.find(
                            (j) =>
                              j.status === "draft" &&
                              j.parentId === job.id &&
                              j.inputs.some((m) => m.stockId === s.id),
                          );
                          if (existing) {
                            selectJob(existing);
                            closeSheet();
                            return;
                          }
                          const next = blankJob(
                            crypto.randomUUID(),
                            entity,
                            new Date().toISOString(),
                          );
                          next.parentId = job.id;
                          next.source = s.location_id;
                          const p = data.products.find(
                            (v) => v.id === s.product_id,
                          );
                          next.inputs = [
                            {
                              id: crypto.randomUUID(),
                              stockId: s.id,
                              productId: s.product_id,
                              name: p?.title || s.sku,
                              code: s.sku,
                              unit: s.metadata.unit || "pcs",
                              quantity: s.quantity,
                              used: 0,
                              unused: 0,
                              scrap: 0,
                              loss: 0,
                            },
                          ];
                          setJob(next);
                          setDirty(true);
                          closeSheet();
                        } else addStock(s);
                      }}
                    >
                      <Photo src={image(s.product_id)} />
                      <span>
                        {data.products.find((p) => p.id === s.product_id)
                          ?.title || s.sku}
                        <small>
                          {s.sku} · {s.quantity} {s.metadata.unit || "pcs"} at{" "}
                          {location(s.location_id)}
                        </small>
                      </span>
                      {job.inputs.some((m) => m.stockId === s.id)
                        ? "Selected"
                        : "+"}
                    </button>
                  ))}
                <Button onClick={closeSheet}>Done</Button>
              </>
            ) : null}
            {sheet === "output" && job ? (
              <>
                <label className="pr-field">
                  Output
                  <select
                    value={job.mode}
                    disabled={!draft}
                    onChange={(e) =>
                      edit((j) => {
                        j.mode = e.target.value as Job["mode"];
                      })
                    }
                  >
                    <option value="same">Same items</option>
                    <option value="different">Different output</option>
                  </select>
                </label>
                {job.mode === "different" ? (
                  <>
                    {job.outputs.map((o) => (
                      <div className="pr-card" key={o.id}>
                        <b>{o.name}</b>
                        {input(
                          "Expected quantity",
                          o.quantity,
                          (v) =>
                            edit((j) => {
                              j.outputs.find((x) => x.id === o.id)!.quantity =
                                Number(v);
                            }),
                          "number",
                        )}
                        {input("Unit", o.unit, (v) =>
                          edit((j) => {
                            j.outputs.find((x) => x.id === o.id)!.unit = v;
                          }),
                        )}
                      </div>
                    ))}
                    <label className="pr-field">
                      Add output product
                      <select
                        value=""
                        onChange={(e) => {
                          const p = data.products.find(
                            (p) => p.id === e.target.value,
                          );
                          if (p)
                            edit((j) => {
                              j.outputs.push({
                                id: crypto.randomUUID(),
                                productId: p.id,
                                name: p.title,
                                code: p.business_product_code || "",
                                unit: "pcs",
                                quantity: 1,
                                returned: 0,
                                accepted: 0,
                                lost: 0,
                              });
                            });
                        }}
                      >
                        <option value="">Choose product / variant</option>
                        {data.products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} · {p.business_product_code}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Link href="/more/products/new">Create a new product</Link>
                    <p>Expected goods are not stock until received.</p>
                  </>
                ) : (
                  <p>
                    Same {grouped(job.inputs)}. Quantities follow the items to
                    send.
                  </p>
                )}
                <Button onClick={closeSheet}>Done</Button>
              </>
            ) : null}
            {sheet === "instructions" && job ? (
              <>
                <label className="pr-field">
                  Work instructions
                  <textarea
                    disabled={locked}
                    value={job.instructions}
                    onChange={(e) =>
                      edit((j) => {
                        j.instructions = e.target.value;
                      })
                    }
                  />
                </label>
                {job.references.map((url) => (
                  <div key={url}><a href={url} target="_blank" rel="noreferrer">
                    Open saved reference
                  </a>
                  <SlipReview entity={entity} job={job.id} url={url} canApply={draft && !locked} apply={(result) => {
                    edit((j) => { j.instructions = [j.instructions, result.work, result.instructions].filter(Boolean).join("\n"); });
                    setNotice("Copied to editable draft instructions. Select the worker and exact stock separately; nothing has been issued.");
                  }} /></div>
                ))}
                <label className="pr-field">
                  Add private reference image / PDF
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    disabled={locked}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const current = draft ? await saveDraft() : job;
                      if (!current) {
                        setNotice(
                          "Add a worker, item or instructions, then save the draft before attaching a reference.",
                        );
                        return;
                      }
                      try {
                        const form = new FormData();
                        form.set("file", file);
                        const r = await fetch(
                            `/api/production/media?entity=${entity}&job=${current.id}`,
                            { method: "POST", body: form },
                          ),
                          result = await r.json();
                        if (!r.ok) throw Error(result.error);
                        edit((j) => {
                          j.references.push(result.url);
                        });
                        setNotice(
                          "Reference uploaded privately. Save instructions to attach it to recorded work.",
                        );
                      } catch (error) {
                        setNotice(
                          error instanceof Error
                            ? error.message
                            : "Reference upload failed",
                        );
                      }
                    }}
                  />
                </label>
                <Button
                  onClick={() => {
                    if (draft) closeSheet();
                    else
                      void run("revise", {
                        instructions: job.instructions,
                        references: job.references,
                      });
                  }}
                >
                  Save instructions
                </Button>
              </>
            ) : null}
            {sheet === "rate" && job ? (
              <RateEditor
                key={`${job.id}:${job.revision}`}
                job={job}
                disabled={locked}
                draft={Boolean(draft)}
                edit={(rate) =>
                  edit((j) => {
                    j.rate = rate;
                  })
                }
                run={run}
                done={closeSheet}
              />
            ) : null}
            {sheet === "receive" && job ? (
              <ReceiptEditor
                job={job}
                data={data}
                disabled={locked}
                record={(p) => run("receive", p)}
                cancel={closeSheet}
              />
            ) : null}
            {sheet === "finalize" && job ? <FinalizeReceiptEditor job={job} data={data} disabled={locked} cancel={closeSheet} record={(p) => run("finalize", p)} /> : null}
            {sheet === "holds" && job ? (
              <HoldEditor
                job={job}
                data={data}
                disabled={locked}
                run={run}
                cancel={closeSheet}
              />
            ) : null}
            {sheet === "reconcile" && job ? (
              <ReconciliationEditor
                job={job}
                data={data}
                disabled={locked}
                record={(p) => run("reconcile", p)}
                requestLoss={(p) => run("material_loss_review", p)}
                cancel={closeSheet}
              />
            ) : null}
            {sheet === "move" ? (
              <MoveEditor
                data={data}
                disabled={locked}
                record={(p) => run("move", p)}
                cancel={closeSheet}
              />
            ) : null}
            {sheet === "history"
              ? data.events
                  .filter((e) => e.event_type !== "save")
                  .map((e) => (
                    <div className="pr-card" key={e.id}>
                      <b>{e.event_type.replaceAll("_", " ")}</b>
                      <small>
                        {e.created_at} · {e.actor_user_id}
                      </small>
                      <pre>
                        {JSON.stringify(e.event_data?.payload, null, 2)}
                      </pre>
                      {e.event_type === "reconcile" && job ? (
                        <Link
                          className="tf-button"
                          target="_blank"
                          href={`/print/production/${job.id}?entity=${entity}&event=${e.id}`}
                        >
                          Print reconciliation
                        </Link>
                      ) : null}
                    </div>
                  ))
              : null}
            {sheet === "sent" && job ? (
              <>
                {job.inputs.map((m) => (
                  <p key={m.id}>
                    {m.name} · {m.code} · {m.quantity} {m.unit}
                  </p>
                ))}
                <p>From {location(job.source)}</p>
                <Button onClick={() => openSheet("additional")}>
                  Send additional materials
                </Button>
                <Link
                  className="tf-button"
                  target="_blank"
                  href={`/print/production/${job.id}?entity=${entity}`}
                >
                  Issue slips / print
                </Link>
                {data.receipts?.map((r) => (
                  <Link
                    key={r.id}
                    className="tf-button"
                    target="_blank"
                    href={`/print/production/${job.id}?entity=${entity}&receipt=${r.id}`}
                  >
                    Receipt {r.received_date} · {r.id.slice(0, 8)}
                  </Link>
                ))}
              </>
            ) : null}
            {sheet === "additional" && job ? (
              <AdditionalIssueEditor
                job={job}
                data={data}
                disabled={locked}
                cancel={closeSheet}
                record={(p) => run("add_issue", p)}
              />
            ) : null}
            {sheet === "options" && job ? (
              <>
                {!draft && job.status !== "completed" ? (
                  <DueEditor
                    key={job.revision}
                    due={job.due}
                    disabled={locked}
                    save={(due) => run("revise", { due })}
                  />
                ) : null}
                <Button onClick={() => newJob(job)}>
                  Repeat setup as new draft
                </Button>
                {draft ? (
                  <Button variant="danger" onClick={() => void run("discard")}>
                    Discard draft only
                  </Button>
                ) : (
                  <Link
                    className="tf-button"
                    target="_blank"
                    href={`/print/production/${job.id}?entity=${entity}`}
                  >
                    Print job record
                  </Link>
                )}
              </>
            ) : null}
          </div>
        </Sheet>
      ) : null}
      {scan ? (
        <ProductCodeScannerDialog
          open
          title={!job && !sheet ? "Scan job slip" : "Scan item label"}
          manualPlaceholder={!job && !sheet ? "Enter job reference or item code" : undefined}
          onClose={() => setScan(false)}
          onScanValue={async (value) => {
            if (!job && !sheet) {
              const code = jobScanQuery(value);
              if (code.id) {
                try { const detail: any = await api.load(code.id); if (detail.job) selectJob(detail.job, null, false); else setNotice("Job not found. Search manually."); }
                catch { setNotice("Job not found. Search manually."); }
              } else if (code.reference) {
                const response = await fetch(`/api/production/home?entity=${encodeURIComponent(entity)}&q=${encodeURIComponent(code.reference)}&filter=All`);
                const found = await response.json();
                const matches = (found.jobs || []).filter((j: Job) => j.reference.toLowerCase() === code.reference!.toLowerCase());
                if (response.ok && matches.length === 1) selectJob(matches[0]);
                else { setQuery(code.reference); setNotice(matches.length > 1 ? "Several jobs match. Choose the exact job." : "Job not found. Search manually."); }
              } else { setQuery(code.search || ""); setPage(1); }
              setScan(false);
              return true;
            }
            setSearch(value);
            if (sheet === "output") await searchProduction("products", { q: value });
            else if (["items", "additional", "move"].includes(String(sheet))) {
              await searchProduction("stock", {
                q: value,
                mode: sheet === "move" ? "move" : "available",
                ...(sheet === "items" && job?.source ? { location: job.source } : {}),
              });
            }
            return true;
          }}
          onResolved={(result) => {
            if (!job && !sheet) setQuery(result.title);
            else if (
              sheet === "items" &&
              job &&
              result.type === "product_passport"
            ) {
              const matches = data.stocks.filter(
                (s) =>
                  s.product_id === result.id &&
                  s.location_id === job.source &&
                  s.status === "in_stock" &&
                  s.quantity > 0 &&
                  !s.metadata.condition &&
                  !s.metadata.reservation,
              );
              if (matches.length === 1) addStock(matches[0]);
              else
                setNotice(
                  "Choose the exact stock identity and quantity from the matching results.",
                );
              setSearch(result.title);
            } else setSearch(result.title);
            setScan(false);
          }}
        />
      ) : null}
    </section>
  );
}
function DueEditor({
  due,
  disabled,
  save,
}: {
  due: string;
  disabled: boolean;
  save: (due: string) => unknown;
}) {
  const [value, setValue] = useState(due);
  return (
    <div className="pr-card">
      <label>
        Agreed due date
        <input
          type="date"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <button onClick={() => setValue("")}>Remove date</button>
      <Button
        disabled={disabled || value === due}
        onClick={() => void save(value)}
      >
        Save due date
      </Button>
    </div>
  );
}
function RateEditor({
  job,
  disabled,
  draft,
  edit,
  run,
  done,
}: {
  job: Job;
  disabled: boolean;
  draft: boolean;
  edit: (r: Job["rate"]) => void;
  run: (a: Command["action"], p: any) => Promise<boolean>;
  done: () => void;
}) {
  const [rate, setRate] = useState(job.rate),
    [payment, setPayment] = useState({
      amount: "",
      method: "Cash",
      date: new Date().toISOString().slice(0, 10),
      reference: "",
    });
  return (
    <fieldset disabled={disabled}>
      <label className="pr-field">
        Agreement
        <select
          value={rate.status}
          onChange={(e) =>
            setRate({
              ...rate,
              status: e.target.value as Job["rate"]["status"],
            })
          }
        >
          <option value="to_agree">To agree</option>
          <option value="agreed">Agreed</option>
        </select>
      </label>
      {rate.status === "agreed" ? (
        <>
          <label className="pr-field">
            Rate
            <input
              type="number"
              min="0"
              value={rate.rate ?? ""}
              onChange={(e) =>
                setRate({
                  ...rate,
                  rate: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </label>
          <label className="pr-field">
            Billable basis
            <select
              value={rate.basis}
              onChange={(e) =>
                setRate({
                  ...rate,
                  basis: e.target.value as Job["rate"]["basis"],
                })
              }
            >
              <option value="accepted">Per accepted unit</option>
              <option value="fixed">Fixed job</option>
            </select>
          </label>
          <label className="pr-field">
            Due under this agreement
            <select
              value={rate.due}
              onChange={(e) =>
                setRate({ ...rate, due: e.target.value as Job["rate"]["due"] })
              }
            >
              <option value="approval">Requires charge approval</option>
              <option value="acceptance">On acceptance</option>
              <option value="completion">On completion</option>
            </select>
          </label>
        </>
      ) : null}
      <Button
        onClick={() => {
          if (draft) {
            edit(rate);
            done();
          } else void run("rate", { rate });
        }}
      >
        Save rate decision
      </Button>
      {!draft ? (
        <div className="pr-card">
          <p>
            Recognised{" "}
            {charges(job) === null ? "Not agreed" : money(charges(job)!)}
          </p>
          <p>
            Paid {money(job.paid)} · Due{" "}
            {payable(job) === null ? "Not established" : money(payable(job)!)}
          </p>
          <details>
            <summary>Record payment for this job</summary>
            <p>Staff-recorded payment, not a bank transfer. {job.reference}</p>
            <p>
              Accounting mapping remains under review; this does not
              automatically export taxes or withholding.
            </p>
            {(["amount", "date", "reference"] as const).map((k) => (
              <label key={k} className="pr-field">
                {k}
                <input
                  type={
                    k === "amount" ? "number" : k === "date" ? "date" : "text"
                  }
                  value={payment[k]}
                  onChange={(e) =>
                    setPayment({ ...payment, [k]: e.target.value })
                  }
                />
              </label>
            ))}
            <label className="pr-field">
              Method
              <select
                value={payment.method}
                onChange={(e) =>
                  setPayment({ ...payment, method: e.target.value })
                }
              >
                {["Cash", "UPI", "Bank transfer", "Cheque"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <Button onClick={() => void run("payment", payment)}>
              Record payment
            </Button>
          </details>
          {job.rate.due === "approval" && charges(job) !== null ? (
            <details>
              <summary>Approve recognised charges</summary>
              <label className="pr-field">
                Approval reference
                <input
                  value={payment.reference}
                  onChange={(e) =>
                    setPayment({ ...payment, reference: e.target.value })
                  }
                />
              </label>
              <Button
                onClick={() =>
                  void run("approve_charges", {
                    amount: charges(job),
                    reference: payment.reference,
                  })
                }
              >
                Approve {money(charges(job)!)}
              </Button>
              <p>
                Does not execute or record payment. Earlier approvals cannot be
                reduced here.
              </p>
            </details>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}
import { PrintDocumentButton } from "@/components/bridge/PrintDocumentButton";
