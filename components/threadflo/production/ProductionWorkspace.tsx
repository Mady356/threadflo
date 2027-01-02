"use client";
import { businessDateOf, businessToday } from "@/lib/threadflo/business-calendar";
import {safeMoreReturn} from "@/lib/threadflo/more-stock";
import { PassportButton } from '@/components/passport/PassportButton';
import { AskThreadfloLink } from '../intelligence/AskThreadfloLink';
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { SlipReview } from "./SlipReview";
import { JobListCard } from "./JobListCard";
import { TransferWorkspace } from "./TransferWorkspace";
import {ProductionRecords} from './ProductionRecords';
import { ShareButton } from "@/components/share/ShareSheet";
import { jobSlipUrl, productionShareAdapter } from "@/lib/share/adapters/production";
import { ChevronLeft, ChevronRight, MoreVertical, Plus, Search, ScanLine,Printer } from "lucide-react";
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
import { Button, DirectoryRecord, Sheet, Photo, SearchInput, money } from "../ui";
import { SlotLines } from "../agents/slots";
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
import { jobHomeGroups, jobNextAction, jobScanQuery } from "@/lib/production/presentation";
import dynamic from "next/dynamic";
const DeclinedChangeReceive = dynamic(() => import('./DeclinedChangeReceive').then(module => module.DeclinedChangeReceive));
const IncrementalReceive = dynamic(() => import('./IncrementalReceive').then(module => module.IncrementalReceive));
// Loaded when scanning starts; the dialog depends on the operational store.
const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then((m) => m.ProductCodeScannerDialog),
);
import { WorkerRows, WorkerJobCard, AddWorkerForm, SavedDrafts } from "./WorkerViews";
import { workerWorkTypes, workerProcess, workerUnavailable, type ProductionWorker } from "@/lib/production/workers";
import type {ProductionOrder} from '@/lib/production/orders';
import {PrimaryActionBar,HomeHeader} from '../foundation';
import {ApprovedIcon} from '../ApprovedIcon';
import {canAccessFunction} from '@/lib/function-access';
import {JobIssueDetail} from './JobIssueDetail';
import {JobReceive} from './JobReceive';
import {MultiIssueReceive} from './MultiIssueReceive';
import './production-home.css';
import type {ProductionData} from './useProduction';
const ProductionOrders=dynamic(()=>import('./ProductionOrders').then(m=>m.ProductionOrders));
const JobIssueComposer=dynamic(()=>import('./JobIssueComposer').then(m=>m.JobIssueComposer));
type SheetName =
  | "drafts"
  | "editWorker"
  | "addWorker"
  | "workerDetails"
  | "requests"
  | "assignWorker"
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
  const requestedSection=params.get('section');
  const [section,setSection]=useState<'issues'|'orders'|'transfer'>(entry==='move'||requestedSection==='transfer'?'transfer':requestedSection==='orders'?'orders':'issues');
  useEffect(()=>setSection(entry==='move'||requestedSection==='transfer'?'transfer':requestedSection==='orders'?'orders':'issues'),[entry,requestedSection]);
  function chooseSection(value:'issues'|'orders'|'transfer') {
    setSection(value);
    const url=new URL(window.location.href);url.searchParams.set('section',value);
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }
  const [composing,setComposing]=useState(false),[fromOrder,setFromOrder]=useState<ProductionOrder|undefined>();
  const [selectingReceipts,setSelectingReceipts]=useState(false),[receiptSelections,setReceiptSelections]=useState<Record<string,Job>>({}),[batchReceive,setBatchReceive]=useState<{jobs:Job[];data:ProductionData}|null>(null),[openingReceipts,setOpeningReceipts]=useState(false);
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState(params.get('records')==='1'?"Completed":"Active"),
    [page, setPage] = useState(1);
  const [selectedWorker, setSelectedWorker] = useState(params.get("worker") || ""),
    [workType, setWorkType] = useState("All"),
    [assignment, setAssignment] = useState<any>(null);
  const homeQuery = useMemo(() => ({ query, filter, page, worker: selectedWorker, workType, legacy: !selectedWorker }), [query, filter, page, selectedWorker, workType]);
  const api = useProduction(entity, auth.user?.id || "", homeQuery),
    [job, setJob] = useState<Job | null>(null),
    [sheet, setSheet] = useState<SheetName>(null),
    [search, setSearch] = useState(""),
    [notice, setNotice] = useState(""),
    [scan, setScan] = useState(false),
    [draftsOpen, setDraftsOpen] = useState(false);
  const loadProduction = api.load, searchProduction = api.search;
  const [rateFirst, setRateFirst] = useState(false);
  const [lateJobs, setLateJobs] = useState<Job[]>([]);
  const [workerName, setWorkerName] = useState(""),
    [workerPhone, setWorkerPhone] = useState(""),
    [workerStep, setWorkerStep] = useState("");
  const latest = useRef(job);
  latest.current = job;
  const saved = useRef(""),
    boot = useRef(""),
    root = useRef<HTMLElement>(null),
    sheetOpen = useRef(false),
    receiptScan = useRef<((value: string) => Promise<boolean>) | null>(null),
    sheetIntent = useRef(0),
    [dirty, setDirty] = useState(false);
  const data = api.data,
    locked = api.busy || api.uncertain || api.detailLoading;
  const scope = `${auth.user?.id}:${entity}`;
  const scopeEntry = useRef(params.get("worker") || "");
  scopeEntry.current = params.get("worker") || "";
  const refreshProduction = api.load;
  const previousScope = useRef(scope);
  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    setJob(null);
    setSelectedWorker(scopeEntry.current);
    setWorkType("All");
    setQuery("");
    setPage(1);
    setDirty(false);
    setSheet(null);
    setComposing(false);setFromOrder(undefined);
    setSelectingReceipts(false);setReceiptSelections({});setBatchReceive(null);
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
    if (api.recovered?.worker) {
      setNotice("Original worker creation confirmed saved.");
      setSheet(null);
      void refreshProduction();
    }
  }, [api.recovered, refreshProduction]);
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
    if(next==='receivePicker'){setJob(null);setSelectedWorker('');setSection('issues');setFilter('Active');setSelectingReceipts(true);setReceiptSelections({});setSheet(null);return;}
    sheetIntent.current++;
    if (next === "next") nextStepOpening.current = false;
    setSearch("");
    if (closingHistory.current) {
      queuedSheet.current = next;
      return;
    }
    setSheet(next);
  }
  function selectJob(j: Job, next: SheetName = null, fetchDetail = true, replace = false) {
    setJob(structuredClone(j));
    saved.current = JSON.stringify(j);
    setDirty(false);
    const originalChange = entry === "receive" && next === "receive" && params.get("job") === j.id &&
      params.get("order") && params.get("change");
    const scannerReturn=params.get("fromScanner");
    const jobUrl = originalChange ? "/production/job-receive?" + params.toString()
      : `/production?job=${encodeURIComponent(j.id)}&entity=${encodeURIComponent(j.entity)}`+(scannerReturn?"&fromScanner="+encodeURIComponent(scannerReturn):"");
    if (replace || latest.current?.id === j.id) window.history.replaceState(window.history.state, "", jobUrl);
    else window.history.pushState({...window.history.state, productionView: "job"}, "", jobUrl);
    openSheet(fetchDetail ? null : next);
    const intent = sheetIntent.current;
    if (fetchDetail) void api.load(j.id).then((detail: any) => {
      if (latest.current?.id === j.id && detail.job && latest.current.revision <= detail.job.revision && JSON.stringify(latest.current) === saved.current) {
        setJob(detail.job);
        saved.current = JSON.stringify(detail.job);
        if (sheetIntent.current === intent) openSheet(next);
      }
    }).catch(e => setNotice(e.message));
  }
  function newJob(parent?: Job, chosenWorker?: ProductionWorker, replace = false) {
    const next = parent
      ? repeatJob(parent, crypto.randomUUID(), new Date().toISOString())
      : blankJob(crypto.randomUUID(), entity, new Date().toISOString());
    if (next.mode === "different") next.receiptMode = "single";
    else delete next.receiptMode;
    const preset = chosenWorker || data?.workers.find(w => w.id === (selectedWorker || params.get("party")));
    if (!parent && preset) {
      next.worker = preset.id;
      next.process = workerProcess(preset, workType);
    }
    if (!parent) {
      const defaultGodown=workspace.data?.entities.find(branch=>branch.id===entity)?.default_godown_id;
      const defaultLocation=data?.locations.find(location=>location.company_entity_id===entity&&location.id===defaultGodown);
      if(defaultLocation)next.source=defaultLocation.id;
      else if (data?.locations.length === 1) next.source = data.locations[0].id;
    }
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
    const jobUrl = `/production?job=${encodeURIComponent(next.id)}&entity=${encodeURIComponent(entity)}`;
    if (replace) window.history.replaceState(window.history.state, "", jobUrl);
    else window.history.pushState({...window.history.state, productionView: "job"}, "", jobUrl);
    // A prefilled draft has not been persisted. Retain its one ID through autosave/retry.
    saved.current = "";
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
      if (found) selectJob(found, entry === "receive" ? "receive" : null, true, true);
      else void loadProduction(wanted).then((detail: any) => {
        if (detail.job) selectJob(detail.job, entry === "receive" ? "receive" : null, false, true);
      }).catch(() => undefined);
    } else if (entry === "new") setComposing(true);
    else if (entry === "receive") setSelectingReceipts(true);
    else if (entry === "move") setSection('transfer');
  }, [data, scope, loadProduction]); // Entry is consumed once, never resets edited work on refresh.
  const restoredReceiptScope=useRef('');
  useEffect(()=>{if(!data||restoredReceiptScope.current===scope)return;restoredReceiptScope.current=scope;try{const saved=JSON.parse(localStorage.getItem(`threadflo:receive-selection:v1:${scope}`)||'null');if(saved){if(!Array.isArray(saved.jobs)||!saved.jobs.length||saved.jobs.some((j:Job)=>j.entity!==entity)||!saved.data)throw Error('Invalid receipt');setBatchReceive(saved);}}catch{setNotice('A receipt saved on this device could not be opened. Check the job before entering it again.');}},[data,scope,entity]);
  async function continueReceipts() {
    if(openingReceipts||!Object.keys(receiptSelections).length)return;
    setOpeningReceipts(true);
    try {
      const details=await Promise.all(Object.values(receiptSelections).map(job=>api.load(job.id) as Promise<ProductionData&{job:Job}>));
      const jobs=details.map(detail=>detail.job);
      if(jobs.some(job=>!job||job.entity!==entity||job.status==='completed'||job.status==='draft'))throw Error('One of these jobs changed. Choose again from the list.');
      if(jobs.some(job=>job.receiptWorkflowVersion===2)&&!jobs.every(job=>job.receiptWorkflowVersion===2))throw Error('Older jobs are received one at a time. Choose them separately.');
      const merged={...data!,workers:[...new Map(details.flatMap(detail=>detail.workers).map(worker=>[worker.id,worker])).values()],products:[...new Map(details.flatMap(detail=>detail.products).map(product=>[product.id,product])).values()],stocks:[...new Map(details.flatMap(detail=>detail.stocks).map(stock=>[stock.id,stock])).values()]};
      if(jobs.length===1)selectJob(jobs[0],'receive',false);
      else {
        const saved={jobs,data:merged};
        localStorage.setItem(`threadflo:receive-selection:v1:${scope}`,JSON.stringify(saved));
        setBatchReceive(saved);
      }
    } catch(error) {setNotice((error as Error).message);}
    finally {setOpeningReceipts(false);}
  }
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
      if (sheet === "worker" || sheet === "assignWorker") void searchProduction("workers", { q }).catch((e) => setNotice(e.message));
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
  const navigation = useRef({api,entity,selectJob});
  navigation.current = {api,entity,selectJob};
  useEffect(() => {
    const pop = async () => {
      if (closingHistory.current) {
        closingHistory.current = false;
        const next = queuedSheet.current;
        queuedSheet.current = null;
        setSheet(next);
        return;
      }
      const wasSheet = sheetOpen.current;
      sheetOpen.current = false;
      setSheet(null);
      if (wasSheet) return;
      const url = new URL(window.location.href), nav = navigation.current;
      if (url.pathname !== "/production" || (url.searchParams.get("entity") && url.searchParams.get("entity") !== nav.entity)) return;
      const wanted = url.searchParams.get("job");
      if (wanted === latest.current?.id) return;
      if (nav.api.busy || nav.api.uncertain) { window.history.forward(); setNotice("Check the current save before leaving this job."); return; }
      if (latest.current?.status === "draft" && meaningful(latest.current)) {
        if (!(await saveDraftRef.current())) { window.history.forward(); return; }
      }
      if (wanted) {
        void nav.api.load(wanted).then((result:any)=>{if(result.job) nav.selectJob(result.job,null,false,true);}).catch(e=>setNotice(e.message));
      } else {
        setJob(null);setDirty(false);setSelectedWorker(url.searchParams.get("worker") || "");setPage(1);
        void nav.api.load();
      }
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
    const scannerReturn=params.get("fromScanner");
    if(scannerReturn?.startsWith("/production?") || scannerReturn?.startsWith("/scan/item/")){
      router.replace(scannerReturn);setJob(null);setScan(false);return;
    }
    const sourceReturn=safeMoreReturn(params.get("return"),"");
    if(sourceReturn){router.push(sourceReturn);return;}
    if (window.history.state?.productionView === "job") { window.history.back(); return; }
    setJob(null);
    setDirty(false);
    window.history.replaceState(window.history.state, "", `/production?entity=${encodeURIComponent(entity)}${selectedWorker ? `&worker=${encodeURIComponent(selectedWorker)}` : ""}`);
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
  const directoryScroll = useRef(0);
  function openWorker(value: ProductionWorker) {
    directoryScroll.current = window.scrollY;
    setSelectedWorker(value.id); setFilter("Active"); setPage(1); setNotice("");
    window.history.pushState({...window.history.state, productionView: "worker"}, "", `/production?entity=${encodeURIComponent(entity)}&worker=${encodeURIComponent(value.id)}`);
    window.scrollTo(0,0);
  }
  function closeWorker() {
    if (window.history.state?.productionView === "worker") { window.history.back(); return; }
    setSelectedWorker(""); setPage(1); setNotice("");
    window.history.replaceState(window.history.state, "", `/production?entity=${encodeURIComponent(entity)}`);
    requestAnimationFrame(()=>window.scrollTo(0,directoryScroll.current));
  }
  // Late work can be older than the first page of jobs, so it is read on its own.
  const showLate = Boolean(entity && auth.user?.id) && !job && !selectedWorker && section === "issues" && filter === "Active" && !query && !selectingReceipts;
  const jobRevisions = data?.jobs.map((row) => `${row.id}:${row.revision}`).join();
  useEffect(() => {
    if (!showLate) return;
    const controller = new AbortController();
    void fetch(`/api/production/home?${new URLSearchParams({ entity, filter: "Overdue", q: "", cursor: "0", view: "jobs" })}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const body = await response.json();
        if (!controller.signal.aborted) setLateJobs(Array.isArray(body.jobs) ? body.jobs.filter((row: Job) => row.entity === entity && row.status === "active") : []);
      })
      .catch(() => { /* The jobs already on screen still show which are late. */ });
    return () => controller.abort();
  }, [showLate, entity, jobRevisions]);
  if (!data)
    return (
      <section className="pr-workspace pr-loading">
        <HomeHeader title="Production" />
        <div className="pr-search-row">
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
            placeholder="Worker, job or item"
          />
        </div>

        <p role="status">{api.status || "Loading authorised workers and jobs…"}</p>
        {api.error ? (
          <div className="pr-warning" role="alert">
            {api.error}
            <Button onClick={() => void api.load().catch(() => undefined)}>
              Try again
            </Button>
          </div>
        ) : <div className="pr-card" aria-hidden="true">Loading authorised workers…</div>}
      </section>
    );
  const jobs = data.jobs.filter(
      (j) => j.status !== "draft" && j.status !== "discarded",
    ),
    drafts = data.jobs.filter((j) => j.status === "draft" && meaningful(j));
  const today = data.today || new Intl.DateTimeFormat("en-CA", {
    timeZone: data.timezone || "UTC",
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
  const profile = data.workers.find(w => w.id === selectedWorker) as ProductionWorker | undefined;
  const directory = data.directoryAvailable === true;
  const capabilities = [...new Set(["Embroidery", "Stitching", "Dyeing", "Finishing", "Alteration", ...(data.workTypes || [])])];
  const profileJobs = jobs.filter(j=>j.worker===selectedWorker);
  const canSend = data.permissions?.issue !== false;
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
      disabled={locked || Boolean(job?.salesLineId)}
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
    drafts: "Saved drafts",
    editWorker: "Edit worker",
    addWorker: "Add worker",
    workerDetails: "Worker details and account",
    requests: "Assign worker",
    assignWorker: "Choose worker",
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
  function returnToJobs() {
    setBatchReceive(null);setSelectingReceipts(false);setReceiptSelections({});
    setSheet(null);setJob(null);setDirty(false);sheetOpen.current=false;
    localStorage.removeItem(`threadflo:receive-selection:v1:${scope}`);
    window.history.replaceState({...window.history.state,productionSheet:false,productionView:false},'',`/production?entity=${encodeURIComponent(entity)}`);
    void api.load();
  }
  /** From a finished receipt to the job it belongs to, optionally to add the rate. */
  function openReceivedJob(received: Job, rate = false) {
    setBatchReceive(null);setSelectingReceipts(false);setReceiptSelections({});
    sheetOpen.current=false;
    localStorage.removeItem(`threadflo:receive-selection:v1:${scope}`);
    setSheet(null);setRateFirst(rate);
    selectJob(received,null,true,true);
  }
  const homeGroups = jobHomeGroups([...new Map([...(showLate ? lateJobs : []), ...filtered].map((row) => [row.id, row])).values()], today);
  const jobCard = (j: Job) => <JobListCard key={j.id} job={j} today={today} worker={worker(j.worker)} disabled={locked||openingReceipts} canReceive={data.permissions?.receive!==false} open={()=>selectJob(j)} receive={()=>selectJob(j,'receive')} selecting={selectingReceipts} selected={Boolean(receiptSelections[j.id])} toggle={()=>setReceiptSelections(current=>{const next={...current};if(next[j.id])delete next[j.id];else next[j.id]=j;return next;})}/>;
  const jobPage = Boolean(job && job.orderGroups?.length && job.status !== "draft");
  if(params.get('records')==='1'&&!job&&!composing&&!params.get('job'))return <ProductionRecords entity={entity} user={auth.user?.id||''} data={data} openMovement={move=>{setTransfer(move);openSheet('transfer');}}/>;
  const receiptSelectionNodes = ["2940:23104", "2941:27073", "2940:23180"];
  const issueHomeNode = selectingReceipts
    ? receiptSelectionNodes[Object.keys(receiptSelections).length]
    : "2940:22547";
  return (
    <section className={!job&&!selectedWorker?'production-home':'pr-workspace'} ref={root} data-figma-node={!job&&!selectedWorker&&section==='issues'?issueHomeNode:undefined}>
      {!job&&!selectedWorker?<HomeHeader title="Production"/>:null}
      {job||selectedWorker?<header className={`pr-header${job?.orderGroups?.length&&!draft?' pr-group-header':''}`}>
        {job || selectedWorker ? (
          <button disabled={api.busy} aria-label="Back to Production" onClick={() => job ? void back() : closeWorker()}>
            <ChevronLeft />
          </button>
        ) : null}
        <div>
          <h1 className={!job && !selectedWorker ? "sr-only" : job && !draft ? "pr-reference" : undefined}>
            {job ? (draft ? "Send work" : job.reference) : "Production"}
          </h1>
          {job&&!job.orderGroups?.length ? <small>
            {draft
              ? dirty
                ? api.status || "Unsaved changes"
                : api.status || "Draft"
              : worker(job.worker)}
          </small> : null}
        </div>
        {!job && !selectedWorker && directory ? <Button disabled={locked || data.permissions?.createWorker === false} onClick={() => openSheet("addWorker")}><Plus/>Add worker</Button> : null}
        {!job && selectedWorker ? <button aria-label="Worker details and account" onClick={()=>openSheet("workerDetails")}><MoreVertical/></button> : null}
        {job?.orderGroups?.length&&!draft?<a className="pr-issue-slip" aria-label="Issue slip" href={jobSlipUrl(job)} target="_blank" rel="noreferrer"><Printer size={18}/></a>:job ? (
          <button aria-label="Job options" onClick={() => openSheet("options")}>
            ···
          </button>
        ) : null}
      </header>:null}
      {!job&&!selectedWorker?<nav className="production-home-tabs" role="tablist" aria-label="Production sections">{([['issues','Jobs'],['orders','Production Orders'],['transfer','Transfers']] as const).map(([id,label])=><button key={id} role="tab" aria-selected={section===id} onClick={()=>{setSelectingReceipts(false);setReceiptSelections({});chooseSection(id);}}>{label}</button>)}</nav>:null}
      {job?.orderGroups?.length&&draft?<section className="pr-card"><h2>{job.name||'Included Production Orders'}</h2>{job.orderGroups.map(g=><p key={g.id}>{g.snapshot.name||g.snapshot.reference} · {g.snapshot.workType}</p>)}<Button disabled={locked} onClick={()=>setComposing(true)}>Edit order handover</Button></section>:null}
      {job && api.detailLoading ? <p className="pr-muted" role="status">Loading job details…</p> : null}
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
      {!job&&!selectedWorker&&section==='issues'?<>
        <div className="production-home-content">
          <div className="tf-approved-context-search"><ApprovedIcon name="search"/><input aria-label="Search jobs" value={query} onChange={event=>{setQuery(event.target.value);setPage(1);}} placeholder={'Search job, karigar or item'}/><span className="production-search-divider" aria-hidden="true"/><button aria-label="Scan job slip" onClick={()=>setScan(true)}><ApprovedIcon name="scan"/></button></div>
          {!selectingReceipts&&filter!=='Completed'&&!query&&section==='issues'?<SlotLines slot="jobs" look="sales" params={{entity}}/>:null}
          {!selectingReceipts&&filter!=='Completed'?<div className="production-receive-entry"><Button disabled={locked||data.permissions?.receive===false} onClick={()=>openSheet('receivePicker')}>Job Receive</Button></div>:null}
          {selectingReceipts ? (
            <div className="production-selection-heading">
              <h2 className="production-list-title">Job Receive</h2>
              <button type="button" disabled={openingReceipts} onClick={() => {
                setSelectingReceipts(false);
                setReceiptSelections({});
              }}>Cancel</button>
            </div>
          ) : filter === 'Completed' ? <h2 className="production-list-title">Completed jobs</h2> : null}
          {api.status==='Loading…'?<p role="status">Loading jobs…</p>:null}
          {selectingReceipts||filter==='Completed' ? <div className="production-job-list">{filtered.map(jobCard)}</div> : <>
            {homeGroups.late.length ? <><h2 className="production-list-title">Late</h2><div className="production-job-list">{homeGroups.late.map(jobCard)}</div></> : null}
            {homeGroups.open.length ? <><h2 className="production-list-title">With karigars</h2><div className="production-job-list">{homeGroups.open.map(jobCard)}</div></> : null}
          </>}
          {!filtered.length&&!homeGroups.late.length&&api.status!=='Loading…'?<p className="production-caption">{query?'No matching jobs.':filter==='Completed'?'No completed jobs yet.':'No work with karigars yet.'}</p>:null}
          {data.nextCursor?<Button disabled={api.status==='Loading…'} onClick={()=>setPage(value=>value+1)}>Load more</Button>:null}
          {!selectingReceipts&&filter!=='Completed'&&!query&&drafts.length ? <><h2 className="production-list-title">Draft jobs</h2><div className="production-job-list">{drafts.map(j=><DirectoryRecord key={j.id} disabled={locked} name={[data.workers.find(w=>w.id===j.worker)?.name,j.process].filter(Boolean).join(' · ')||j.name||'Karigar not chosen'} detail={`Not given out yet · started ${new Date(j.createdAt).toLocaleDateString('en-IN',{day:'numeric',month:'short'})}`} onClick={()=>selectJob(j)}/>)}</div>
            {Number(data.draftCount)>drafts.length?<Button onClick={()=>openSheet('drafts')}>All drafts</Button>:null}</> : null}
        </div>
        <PrimaryActionBar className={selectingReceipts ? "production-home-dock production-home-selecting" : "production-home-dock"}>{selectingReceipts?<Button variant="primary" disabled={locked||openingReceipts||!Object.keys(receiptSelections).length||data.permissions?.receive===false} onClick={()=>void continueReceipts()}>{openingReceipts?'Opening…':`Continue with ${Object.keys(receiptSelections).length} ${Object.keys(receiptSelections).length === 1 ? "job" : "jobs"}`}</Button>:<Button variant="primary" disabled={!canSend||locked} onClick={()=>{setFromOrder(undefined);setComposing(true);}}>New Job Issue</Button>}</PrimaryActionBar>
      </>:!job&&section==='orders'?<ProductionOrders key={`${entity}:${auth.user?.id}`} entity={entity} user={auth.user?.id||''} canWrite={canSend} onIssue={order=>{setFromOrder(order);setComposing(true);}}/>:!job&&section==='transfer'?<>
        <TransferWorkspace key={`${entity}:${auth.user?.id}`} entity={entity} data={data} disabled={locked} canMove={data.permissions?.move??canAccessFunction(auth.user?.role,'godown_transfer')} openHistory={move=>{setTransfer(move);openSheet('transfer');}}/>
      </>:!job && directory ? (
        <>
          {selectedWorker ? <>
            <div className="pr-worker-heading"><h2>{profile?.name || "Worker unavailable"}</h2><p>{profile ? workerWorkTypes(profile).join(" · ") || "Work type not set" : "This worker is not available in this business."}</p></div>
            <div className="pr-tabs pr-worker-tabs" aria-label="Worker jobs">{["Active","Completed"].map(value=><button key={value} aria-pressed={filter===value} onClick={()=>{setFilter(value);setPage(1);}}>{value}</button>)}</div>
          </> : <>
            <div className="pr-search-row pr-worker-search"><SearchInput value={query} onChange={v=>{setQuery(v);setPage(1);}} placeholder="Worker, job or item"/><Button aria-label="Scan job slip or item code" onClick={()=>setScan(true)}><ScanLine/></Button></div>
            <div className="pr-type-filters" aria-label="Work type">{["All",...capabilities].map(type=><button key={type} aria-pressed={workType===type} onClick={()=>{setWorkType(type);setPage(1);}}>{type}</button>)}</div>
            {data.requestCount ? <button className="pr-assignment-row" onClick={()=>openSheet("requests")}><span>Assign worker</span><b>{data.requestCount}</b><ChevronRight size={20}/></button> : null}
          </>}
          {data.draftCount ? <div className="pr-saved-drafts"><button className="pr-summary" onClick={()=>openSheet("drafts")}><span>Saved drafts</span><b>{data.draftCount}</b><ChevronRight size={20}/></button></div> : null}
          {api.status === "Loading…" ? <p className="pr-muted" role="status">Updating workers and jobs…</p> : null}
          {selectedWorker ? <>
            {api.status!=="Loading…" ? profileJobs.map(j=>{const next=jobNextAction(j,data.stocks);return <WorkerJobCard key={j.id} job={j} image={image(j.inputs[0]?.productId)} overdue={overdue(j)} open={()=>selectJob(j)} action={()=>selectJob(j,next.sheet)} actionLabel={next.sheet==="receive" ? "Receive" : next.label} disabled={locked || (next.sheet==="receive" && data.permissions?.receive===false)}/>;}) : null}
            {!profileJobs.length && api.status!=="Loading…" ? <div className="pr-empty"><h2>{filter==="Completed" ? "No completed jobs" : "No active work"}</h2><p>{filter==="Completed" ? "Completed jobs remain here in this worker’s history." : "Send work when goods are ready to hand over."}</p></div> : null}
            {profile ? <footer className="pr-worker-dock"><Button variant="primary" disabled={locked || !canSend || workerUnavailable(profile)} onClick={()=>newJob(undefined,profile)}><Plus size={20}/>Send work</Button></footer> : null}
          </> : <>
            {jobs.map(j=><WorkerJobCard key={j.id} job={j} image={image(j.inputs[0]?.productId)} overdue={overdue(j)} open={()=>selectJob(j)} action={()=>selectJob(j)} actionLabel="Open job" disabled={locked}/>)}
            <WorkerRows workers={data.directoryWorkers || []} open={openWorker} send={w=>newJob(undefined,w)} canSend={canSend} locked={locked}/>
            {!data.directoryWorkers?.length && !jobs.length && api.status!=="Loading…" ? <div className="pr-empty"><h2>{query || workType!=="All" ? "No matching workers" : "Add your first worker"}</h2><p>{query || workType!=="All" ? "Try another name, item or work type." : "Keep work and job history with the people who do it."}</p>{query || workType!=="All" ? <Button onClick={()=>{setQuery("");setWorkType("All");setPage(1);}}>Clear search and filters</Button> : null}</div> : null}
          </>}
          {data.nextCursor ? <Button disabled={api.status==="Loading…"} onClick={()=>setPage(p=>p+1)}>Load more</Button> : null}
          {data.legacy.length ? <details className="pr-section"><summary>Earlier job records</summary>{data.legacy.map(j=><p key={j.id}><Link href={`/production/passport/${j.product_id || j.id}`}>{j.stage} · {j.id.slice(0,8)}</Link></p>)}</details> : null}
        </>
      ) : !job ? (
        <>
          <div className="pr-search-row">
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Worker, job or item"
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
            {["Active", "Completed"].map((f) => (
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
          <Button disabled={locked||data.permissions?.receive===false} onClick={()=>openSheet('receivePicker')}>Job Receive</Button>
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
                    {jobNextAction(j, data.stocks).sheet==='receive'?'Receive':jobNextAction(j, data.stocks).label}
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
                      {businessDateOf(m.recordedAt)} ·{" "}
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
          <PrimaryActionBar><Button variant="primary" disabled={!canSend||locked} onClick={()=>{setFromOrder(undefined);setComposing(true);}}><Plus/>New Job Issue</Button></PrimaryActionBar>
        </>
      ) : jobPage ? null : draft&&job.orderGroups?.length ? (
        <section className="pr-card"><h2>Confirm physical handover</h2><p>{worker(job.worker)} · {job.process} · {location(job.source)}</p><p>{grouped(job.inputs)} selected to send. Planned quantities are not deducted.</p>{job.instructions?<p>{job.instructions}</p>:null}<Button disabled={locked} onClick={()=>openSheet('instructions')}>Instructions and private references</Button><PrimaryActionBar><Button variant="primary" disabled={locked||!canSend||!job.inputs.length} onClick={()=>void run('issue')}>Confirm Job Issue</Button></PrimaryActionBar></section>
      ) : draft ? (
        <fieldset disabled={locked || !canSend} className="pr-draft">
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
                  if (j.process !== e.target.value) j.rate = blankJob(j.id, j.entity, j.createdAt).rate;
                  j.process = e.target.value;
                })
              }
            >
              <option value="">Choose work type</option>
              {[...new Set([...capabilities, ...SRC.stages, job.process].filter(Boolean))].map((v) => (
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
          <Button disabled={Boolean(job.salesLineId)} onClick={() => openSheet("items")}>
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
                {job.salesLineId ? <span className="pr-muted">{m.quantity} {m.unit} reserved</span> : input(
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
                  disabled={Boolean(job.salesLineId)}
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
              Record issue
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
              ? `Finished ${businessDateOf(job.completedAt)} · due was ${job.due || "not set"}`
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
            disabled={locked || (outAny ? data.permissions?.receive === false : !canSend)}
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
                : `${money(charges(job)!)} recognised · ${money(job.paid)} paid${job.advanceApplied ? " · " + money(job.advanceApplied) + " advance applied" : ""} · ${money(payable(job)!)} due under agreement`}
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
          <AskThreadfloLink id={job.id} kind="job"/>
        </>
      )}
      {sheet&&!(sheet==='receive'&&job?.receiptMode==='grouped') ? (
        <div hidden={scan}><Sheet title={titles[sheet]} onClose={closeSheet} paused={scan}>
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
            {sheet === "drafts" ? <SavedDrafts key={`${entity}:${selectedWorker}`} entity={entity} worker={selectedWorker} open={draft=>{
              sheetOpen.current=false;
              window.history.replaceState({...window.history.state,productionView:"job",productionSheet:false},"",window.location.href);
              selectJob(draft,null,true,true);
            }}/> : null}
            {sheet === "addWorker" ? <AddWorkerForm types={capabilities} disabled={locked} create={async value=>{
              const result=await api.command({id:crypto.randomUUID(),operationId:crypto.randomUUID(),revision:0,action:"worker",payload:{...value,workType:value.workTypes[0]}});
              if(result?.worker){closeSheet();setNotice("Worker added.");void api.load();}
            }}/> : null}
            {sheet === "editWorker" && profile ? <AddWorkerForm worker={profile} types={[...new Set([...capabilities,...workerWorkTypes(profile)])]} disabled={locked} create={async value=>{
              const result=await api.command({id:profile.id,operationId:crypto.randomUUID(),revision:0,action:"update_worker",payload:{...value,expectedUpdatedAt:profile.updated_at,archived:workerUnavailable(profile)}});
              if(result?.worker){closeSheet();setNotice("Worker updated. Existing jobs retain their identity.");void api.load();}
            }}/> : null}
            {sheet === "workerDetails" && profile ? <>
              <h2>{profile.name}</h2><p>{workerWorkTypes(profile).join(" · ") || "Work type not set"}</p><p>{profile.phone || "No phone recorded"}</p>
              {data.permissions?.createWorker ? <Button onClick={()=>openSheet("editWorker")}>Edit contact and work types</Button> : null}
              {data.account && data.permissions?.account !== false ? <section className="pr-card"><h3>Worker account · this branch</h3><p>Recognised {money(Number(data.account.recognised))}</p><p>Recorded payments {money(Number(data.account.paid))}</p>{Boolean(data.account.advanceApplied) && <p>Advance applied {money(Number(data.account.advanceApplied))}</p>}<p>Payable {money(Number(data.account.due))}</p>
                {data.permissions?.recordPayment && data.account.advanceApplied !== undefined && <a href={`/more/parties/${profile.id}?view=charges&advance=1&entity=${encodeURIComponent(entity)}`}>Manage worker advances</a>}{Number(data.account.unknown)>0 ? <p>{data.account.unknown} jobs have charges not established.</p> : null}</section> : null}
              <p className="pr-muted">Completed jobs remain in Completed. Open a job’s Rate and charges to review its agreement, recognised charges and recorded payments. Work completion does not mark it paid.</p>
              <Button onClick={()=>{setFilter("Completed");setPage(1);closeSheet();}}>Completed jobs and accounts</Button>
              {workerUnavailable(profile) ? <p className="pr-warning">Archived worker. Historical jobs remain available; new work is disabled.</p> : null}
            </> : null}
            {sheet === "requests" ? <>
              <p className="pr-muted">Assigning a worker saves a linked draft. Record issue only when the original customer items are handed over.</p>
              {(data.requests || []).map(request=><button className="pr-summary" key={request.id} onClick={()=>{setAssignment(request);openSheet("assignWorker");}}><span>{request.snapshot.name}<small>{request.customer || "Customer"} · {request.snapshot.service} · {request.quantity} {request.snapshot.unit || "pcs"}</small></span><ChevronRight size={20}/></button>)}
              {(data.requestCount || 0)>20 ? <p className="pr-muted">Showing the first 20 requests. Further requests appear as these are assigned.</p> : null}
            </> : null}
            {sheet === "assignWorker" && assignment ? <>
              <p>{assignment.snapshot.name} · {assignment.snapshot.service}</p>
              <SearchInput value={search} onChange={setSearch} placeholder="Worker name or mobile"/>
              {data.workers.filter(w=>!workerUnavailable(w) && `${w.name} ${w.phone || ""}`.toLowerCase().includes(search.toLowerCase())).map(w=><button disabled={locked || !canSend} className="pr-summary" key={w.id} onClick={async()=>{
                const result=await api.command({id:crypto.randomUUID(),operationId:crypto.randomUUID(),revision:0,action:"assign",payload:{line:assignment.id,worker:w.id}});
                if(result?.job){closeSheet();selectJob(result.job,null,false);setNotice("Worker assigned. Draft saved; goods have not been issued.");}
              }}><span>{w.name}<small>{workerWorkTypes(w).join(" · ")}</small></span>Assign</button>)}
            </> : null}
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
                      disabled={workerUnavailable(w) || locked}
                      onClick={() => {
                        edit((j) => {
                          j.worker = w.id;
                          if (!j.process) j.process = workerProcess(w, workType);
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
                    disabled={!draft || Boolean(job.salesLineId)}
                    onChange={(e) =>
                      edit((j) => {
                        j.mode = e.target.value as Job["mode"];
                        if (j.mode === "different") j.receiptMode = "single";
                        else delete j.receiptMode;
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
              !draft ? <>
                <p>{job.instructions || "No additional issued instructions."}</p>
                <p className="pr-muted">Original issued instructions are locked. Request a piece-specific change from the linked Production Order.</p>
                {job.orderGroups?.map(group => <Link key={group.id} href={`/production?${new URLSearchParams({ entity, section: "orders", order: group.orderId })}`}>{group.snapshot.reference} · Open Production Order</Link>)}
                {job.references.map(url => <a key={url} href={url} target="_blank" rel="noreferrer">Open saved reference</a>)}
                <Button onClick={closeSheet}>Done</Button>
              </> : <>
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
                    closeSheet();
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
                disabled={locked || data.permissions?.receive === false}
                record={(p) => run("receive", p)}
                scan={select=>{receiptScan.current=select;setScan(true);}}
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
        </Sheet></div>
      ) : null}
      {(scan || Boolean(params.get("scanLabel")) && !job && !params.get("records")) && !job && !sheet ? (
        <ProductCodeScannerDialog open workflow="production" entity={entity} initialCode={params.get("scanLabel") || ""}
          onClose={() => {setScan(false);if(params.has("scanLabel")){const url=new URL(window.location.href);url.searchParams.delete("scanLabel");router.replace(url.pathname+url.search);}}}/>
      ) : scan ? (
        <ProductCodeScannerDialog
          open
          title={!job && !sheet ? "Scan job slip" : "Scan item label"}
          manualPlaceholder={!job && !sheet ? "Enter job reference or item code" : undefined}
          onClose={() => setScan(false)}
          onScanValue={async (value) => {
            if (sheet === "receive" && receiptScan.current) return receiptScan.current(value);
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
        />
      ) : null}
      {sheet==='receive' && job?.receiptWorkflowVersion===2 && entry==="receive" && params.get("job")===job.id && params.get("order") && params.get("change")
        ? <DeclinedChangeReceive key={job.id+params.get("change")} order={params.get("order")!} change={params.get("change")!}
            jobs={[job]} data={data} user={auth.user?.id||''} selectionCache={`threadflo:receive-selection:v1:${scope}`}
            onClose={returnToJobs} onRecorded={returnToJobs} onOpenJob={openReceivedJob}/>
        : sheet==='receive'&&job?.receiptWorkflowVersion===2?<IncrementalReceive key={job.id} jobs={[job]} data={data} user={auth.user?.id||''} selectionCache={`threadflo:receive-selection:v1:${scope}`} onClose={returnToJobs} onRecorded={returnToJobs} onOpenJob={openReceivedJob}/>:sheet==='receive'&&job?.receiptMode==='grouped'?<JobReceive key={`${job.id}:${job.revision}`} job={job} data={data} user={auth.user?.id||''} disabled={locked} error={api.error} uncertain={api.uncertain} onClose={closeSheet} record={payload=>run('receive',payload)} check={()=>void api.check()} retry={()=>void api.retry()}/>:null}
      {job&&jobPage&&sheet!=='receive'&&!batchReceive?<JobIssueDetail key={job.id} job={job} data={data} today={today} disabled={locked} error={api.error} uncertain={api.uncertain} startRate={rateFirst}
        run={(action,payload)=>run(action,payload)} check={()=>void api.check()} retry={()=>void api.retry()}
        onReceive={()=>{setRateFirst(false);openSheet('receive');}} onBack={()=>{setRateFirst(false);void back();}}/>:null}
      {batchReceive?batchReceive.jobs.every(job=>job.receiptWorkflowVersion===2)?<IncrementalReceive jobs={batchReceive.jobs} data={batchReceive.data} user={auth.user?.id||''} selectionCache={`threadflo:receive-selection:v1:${scope}`} onClose={returnToJobs} onRecorded={returnToJobs} onOpenJob={openReceivedJob}/>:<MultiIssueReceive jobs={batchReceive.jobs} data={batchReceive.data} user={auth.user?.id||''} onClose={()=>{setBatchReceive(null);setSelectingReceipts(false);setReceiptSelections({});}} onRecorded={()=>{localStorage.removeItem(`threadflo:receive-selection:v1:${scope}`);setBatchReceive(null);setSelectingReceipts(false);setReceiptSelections({});void api.load();}}/>:null}
      {composing?<JobIssueComposer key={`${entity}:${job?.id||'new'}`} entity={entity} user={auth.user?.id||''} data={data} initialOrder={fromOrder} initialJob={draft&&job?.orderGroups?.length?job:undefined} disabled={locked} command={api.command} onClose={()=>{setComposing(false);setFromOrder(undefined);}} onSaved={savedJob=>{setComposing(false);setFromOrder(undefined);selectJob(savedJob,null,false);}}/>:null}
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
      date: businessToday(),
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
            Paid {money(job.paid)}{job.advanceApplied ? " · Advance applied " + money(job.advanceApplied) : ""} · Due{" "}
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
