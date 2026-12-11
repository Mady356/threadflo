"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import dynamic from "next/dynamic";
import {intelligenceURL} from "./navigation";
const CashReconciliation = dynamic(() => import("./CashReconciliation").then(m => m.CashReconciliation));
const OrderOperations=dynamic(()=>import("./OrderOperations").then(m=>m.OrderOperations));
const ExploreWorkspace=dynamic(()=>import("./ExploreWorkspace").then(m=>m.ExploreWorkspace));
const ProductStock = dynamic(() => import("./ProductStock").then(m => m.ProductStock));
const Storefront = dynamic(() => import("./Storefront").then(m => m.Storefront));
import { ArrowUp, ArrowRight, Menu, Plus, SquarePen, X, ChevronRight, MoreHorizontal, FileText, Package, Scissors, ShoppingBag, Upload, Camera } from "lucide-react";
import { useWorkspaceBootstrap, type Bootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import { Sheet, money } from "../ui";
import { PROPOSAL_LABELS, type Totals } from "@/lib/intelligence/workspace";
import type { ReportResult } from "@/lib/intelligence/reports";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { api, IntelligenceError } from "./client";
import { Reports, ReportView } from "./Reports";
import { HistoryDrawer } from "./HistoryDrawer";
import { AttentionCards, InsightCard, type Insight } from "./InsightCards";
import { DocumentAnswer, type DocumentAnswerData } from "./DocumentAnswer";
import { CUSTOMER_REPLY_TASK, type ProductEvidence, type prepareCustomerReply } from "@/lib/intelligence/product-evidence";
import "./intelligence.css";
import "./creative.css";
type IntelligenceTab = "Ask" | "Reports" | "Explore" | "Map" | "Product & Stock" | "Orders" | "Cash" | "Storefront";
const tabFromView = (view: string | null): IntelligenceTab => {
  switch (view) {
    case "product-stock": return "Product & Stock";
    case "cash": return "Cash";
    case "storefront": return "Storefront";
    case "orders": return "Orders";
    case "explore": return "Explore";
    case "map": return "Map";
    case "reports": return "Reports";
    default: return "Ask";
  }
};
type Chat = {
  context?: { recordLabel?: string; attachment?: {id:string;kind:string;label:string;state?:string;documentKind?:string;status?:string;due?:string|null} };
  id: string;
  title: string;
  domain: string;
  record_id: string | null;
  pinned: boolean;
  archived: boolean;
  updated_at: string;
};
type Candidate = {
  kind?: "purchase" | "product" | "sale" | "job" | "file";
  id: string;
  label: string;
  party: string;
  stage: string;
  total?: number;
  /** Present on record attachments: file processing state or job lifecycle. */
  state?: string;
  documentKind?: string;
  status?: string;
  due?: string | null;
  detail?: string;
  profileId?: string;
};
type Proposal = {
  basis?: { kind: string; page?: number | null; amount?: number };
  id: string;
  capability?: "purchase.delivery" | "production.due_date";
  status: string;
  requester: string;
  purchase_id: string;
  record_id?: string;
  payload_hash?: string;
  after_document: VoucherDocument;
  before_document?: { reference?: string; karigar?: string; due?: string | null; pending?: string };
  before_totals: Totals;
  after_totals: Totals;
  expires_at: string;
  result?: { status?: string; reason?: string; recovered?: boolean } | null;
};
type DueProposal = Omit<Proposal, "before_totals" | "after_totals"> & { before_totals: { due: string | null }; after_totals: { due: string } };
type Run = {
  id: string;
  question: string;
  created_at: string;
  status: string;
  answer?: {
    text: string;
    customerReply?: ReturnType<typeof prepareCustomerReply>;
    productEvidence?: ProductEvidence;
    provider?: string;
    proposalId?: string;
    report?: ReportResult;
    totals?: Totals;
    candidates?: Candidate[];
    hasMore?: boolean;
    choices?: { label: string; question: string; refine?: { category: string } }[];
    records?: {id:string;kind:string;label:string;href:string;detail:string;amount?:number}[];
    sourceRecords?: {id:string;kind:string;label:string;href:string;detail:string;amount?:number}[];
    insights?: Insight[];
    coverage?: { title: string; detail: string }[];
    disabledRules?: { title: string; blocker?: string }[];
    saveOffer?: { definition: ReportResult["definition"]; title: string };
    nonAi?: boolean;
    redacted?: string;
    unsupported?: string | boolean;
  } & DocumentAnswerData;
};
type Detail = {
  chat: Chat;
  runs: Run[];
  proposals: Proposal[];
  next: string | null;
};
function CopyReply({ text }: { text: string }) {
  const [status,setStatus] = useState("");
  return <><button type="button" className="in-pill" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setStatus("Reply copied."); }
    catch { setStatus("Select the prepared text to copy it."); }
  }}>Copy reply</button><span role="status">{status}</span></>;
}
function ProposalCard({
  proposal: p,
  canApprove,
  busy,
  onCommand,
  onEdit,
  owned = true,
  uncertain = false,
}: {
  proposal: Proposal;
  canApprove: boolean;
  busy: boolean;
  onCommand: (p: Proposal, action: string) => void;
  onEdit: (p: Proposal) => void;
  owned?: boolean;
  uncertain?: boolean;
}) {
  const executable =
    ["ready", "awaiting"].includes(p.status) &&
    Date.parse(p.expires_at) > Date.now();
  const charges =
    p.after_document.extractedInvoice?.charges?.filter(
      (c) => c.kind === "freight",
    ) || [];
  let pages: { url: string; mime?: string; name?: string }[] = [];
  try {
    const parsed = JSON.parse(String(p.after_document.h.capture_pages || "[]"));
    if (Array.isArray(parsed))
      pages = parsed.filter(
        (v) =>
          typeof v.url === "string" &&
          /^\/api\/(capture\/assets|vision\/documents)\/[0-9a-f-]+(?:\?|$)/i.test(
            v.url,
          ),
      );
  } catch {
    /* Historical records may not retain page metadata. */
  }
  return (
    <article className="in-proposal">
      <div className="in-eyebrow">
        {p.status === "applied" ? "Recorded" : "This will record"}
      </div>
      <h3>Proposed purchase update</h3>
      <p>
        {String(p.after_document.h.vchr || p.purchase_id)} · received, accounts
        pending
      </p>
      <div className="in-table-scroll">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["delivery", "Delivery"],
                ["taxable", "Taxable value"],
                ["tax", "Tax"],
                ["round", "Round off"],
                ["total", "Purchase total"],
              ] as [keyof Totals, string][]
            ).map(([k, label]) => (
              <tr key={k}>
                <td>{label}</td>
                <td>{money(p.before_totals[k])}</td>
                <td>{money(p.after_totals[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="in-muted">
        No stock, payment or accounting posting.{" "}
        {p.basis?.kind === "invoice_extraction"
          ? "Amount from this purchase’s retained OCR extraction; it may be wrong."
          : "Amount supplied by you."}{" "}
        Verify against the original invoice. No source page is asserted without
        evidence.
      </p>
      <details className="in-evidence">
        <summary>Invoice evidence</summary>
        {charges.length ? (
          charges.map((c, i) => (
            <p key={i}>
              {c.description || "Freight"} ·{" "}
              {c.amount === null ? "Amount unreadable" : money(c.amount)} ·{" "}
              {c.page_number
                ? `Extracted from page ${c.page_number}`
                : "Source page not recorded"}
              <small>
                Supplier extraction, not independently verified. Record{" "}
                {String(p.after_document.h.vchr || p.purchase_id)}.
              </small>
            </p>
          ))
        ) : (
          <p>
            No extracted delivery evidence is retained on this purchase. Verify
            the original invoice before applying.
          </p>
        )}
        {pages.map((page, i) => (
          <a key={page.url} href={page.url} target="_blank" rel="noreferrer">
            Open retained invoice source {i + 1} ↗
          </a>
        ))}
        {!pages.length && (
          <Link href={`/r/${p.purchase_id}`}>
            View this purchase and its retained source
          </Link>
        )}
      </details>
      <p role="status">
        {PROPOSAL_LABELS[p.status] || p.status}
        {!executable && ["ready", "awaiting"].includes(p.status)
          ? " · expired"
          : ""}
      </p>
      <Link href={`/r/${p.purchase_id}`}>Open purchase</Link>
      <div className="in-actions">
        {uncertain && (
          <p role="status">
            Outcome not yet confirmed. Check status or retry the same approval
            before editing.
          </p>
        )}
        {uncertain && executable && canApprove && (
          <button disabled={busy} onClick={() => onCommand(p, "apply")}>
            Retry same approval
          </button>
        )}
        {executable && !uncertain && (
          <>
            <button
              disabled={busy}
              className="in-primary"
              onClick={() => onCommand(p, canApprove ? "apply" : "request")}
            >
              {canApprove ? "Apply change" : "Send for approval"}
            </button>
            {owned && (
              <button disabled={busy} onClick={() => onEdit(p)}>
                Edit
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => onCommand(p, owned ? "discard" : "decline")}
            >
              {owned ? "Discard" : "Decline"}
            </button>
          </>
        )}
        <button disabled={busy} onClick={() => onCommand(p, "status")}>
          Check status
        </button>
      </div>
    </article>
  );
}
/** Production due-date proposal: exact before/after, explicit non-effects, secure apply. */
function DueDateCard({
  proposal: p,
  busy,
  uncertain,
  onCommand,
  onEdit,
}: {
  proposal: DueProposal;
  busy: boolean;
  uncertain: boolean;
  onCommand: (p: Proposal, action: string) => void;
  onEdit: (p: Proposal) => void;
}) {
  const raw = p as unknown as Proposal;
  const executable = p.status === "ready" && Date.parse(p.expires_at) > Date.now();
  const job = p.before_document || {};
  return (
    <article className="in-proposal">
      <div className="in-eyebrow">{p.status === "applied" ? "Recorded" : "This will record"}</div>
      <h3>Change job due date</h3>
      <p>
        {job.reference} · {job.karigar} · {job.pending} still to come back
      </p>
      <div className="in-table-scroll">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Due date</td>
              <td>{p.before_totals.due || "Not recorded"}</td>
              <td>{p.after_totals.due}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="in-muted">
        Only the due date changes, as a Production revision with its own job event. Not changed: items sent or received,
        stock, rate, payments, and no message is sent to the karigar.
      </p>
      <p role="status">
        {PROPOSAL_LABELS[p.status] || p.status}
        {!executable && p.status === "ready" ? " · expired" : ""}
        {p.result?.reason ? ` · ${p.result.reason}` : ""}
        {p.result?.recovered ? " · confirmed after a lost response" : ""}
      </p>
      {p.record_id && <Link href={`/production?job=${p.record_id}`}>Open job</Link>}
      <div className="in-actions">
        {uncertain && (
          <p role="status">Outcome not yet confirmed. Check status or retry the same approval before editing.</p>
        )}
        {executable && (
          <>
            <button disabled={busy} className="in-primary" onClick={() => onCommand(raw, "apply")}>
              {uncertain ? "Retry same approval" : "Apply change"}
            </button>
            {!uncertain && (
              <>
                <button disabled={busy} onClick={() => onEdit(raw)}>Edit date</button>
                <button disabled={busy} onClick={() => onCommand(raw, "discard")}>Discard</button>
              </>
            )}
          </>
        )}
        <button disabled={busy} onClick={() => onCommand(raw, "status")}>Check status</button>
      </div>
    </article>
  );
}
function AnyProposal(props: Parameters<typeof ProposalCard>[0]) {
  if (props.proposal.capability === "production.due_date")
    return (
      <DueDateCard
        proposal={props.proposal as unknown as DueProposal}
        busy={props.busy}
        uncertain={!!props.uncertain}
        onCommand={props.onCommand}
        onEdit={props.onEdit}
      />
    );
  return <ProposalCard {...props} />;
}
export default function IntelligenceWorkspace({ cashEnabled, storefrontEnabled = false }: { cashEnabled: boolean; storefrontEnabled?: boolean }) {
  const bootstrap = useWorkspaceBootstrap(),
    auth = useAuth();
  if(bootstrap.error)return <section className="in-workspace"><h1>Intelligence</h1><p role="alert">{bootstrap.error}</p><button onClick={bootstrap.retry}>Retry store loading</button></section>;
  if(!bootstrap.data)return <section className="in-workspace"><h1>Intelligence</h1><p role="status">Loading your store…</p></section>;
  return (
    <Workspace
      key={`${auth.user?.id}|${auth.user?.businessId}|${bootstrap.data.activeEntityId}`}
      workspace={bootstrap.data}
      cashEnabled={cashEnabled}
      storefrontEnabled={storefrontEnabled}
    />
  );
}
function Workspace({ workspace, cashEnabled, storefrontEnabled }: { workspace: Bootstrap; cashEnabled: boolean; storefrontEnabled: boolean }) {
  const workspaceControl = useWorkspaceBootstrap();
  const s = {activeEntityId:workspace.activeEntityId,activeUser:workspace.user,locations:workspace.locations,companyEntities:workspace.entities,businessGroup:workspace.business},
    auth = useAuth(),
    entity = s.activeEntityId;
  const navigation=useSearchParams();
  const tab = tabFromView(navigation.get("view"));
  const [detail, setDetail] = useState<Detail | null>(null),
    [question, setQuestion] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [history, setHistory] = useState(false),
    [historyLoaded, setHistoryLoaded] = useState(false),
    [threads, setThreads] = useState<Chat[]>([]),
    [search, setSearch] = useState(""),
    [archived, setArchived] = useState(false),
    [more, setMore] = useState(false),
    [attach, setAttach] = useState(false),
    [attachmentMenu, setAttachmentMenu] = useState(false),
    [records, setRecords] = useState<Candidate[]>([]),
    [moreRecords, setMoreRecords] = useState(false),
    [recordSearch, setRecordSearch] = useState(""),
    [recordKind, setRecordKind] = useState<"purchase" | "product" | "sale" | "job">("purchase"),
    [attached, setAttached] = useState<Candidate | null>(null),
    [manage, setManage] = useState(false),
    [title, setTitle] = useState(""),
    [editing, setEditing] = useState<Proposal | null>(null),
    [amount, setAmount] = useState(""),
    [initialReport, setInitialReport] = useState<ReportResult | null>(null),
    [reportContext, setReportContext] = useState<ReportResult | null>(null),
    [uncertain, setUncertain] = useState(false);
  const changeTab = (next: IntelligenceTab) => {
    intelligenceURL({
      view: next === "Ask" ? null : next === "Product & Stock" ? "product-stock" : next.toLowerCase(),
      place: null, item: null, batch: null, case: null,
    });
  };
  const [approvals, setApprovals] = useState<Proposal[] | null>(null);
  const [answerSave, setAnswerSave] = useState<ReportResult | null>(null),
    [reportName, setReportName] = useState("");
  const [unresolved, setUnresolved] = useState<string[]>([]);
  const [hiddenInsights, setHiddenInsights] = useState<string[]>([]);
  const [dueEdit, setDueEdit] = useState<{ jobId: string; label: string; proposalId?: string } | null>(null),
    [dueDate, setDueDate] = useState(""),
    [uploadKind, setUploadKind] = useState<"purchase_invoice" | "product_photo">("purchase_invoice");
  useEffect(()=>{
    const query=new URLSearchParams(window.location.search);
    const id=query.get('product')||query.get('record'),kind=query.has('product')?'product':query.get('kind');
    if(!id||!kind)return;
    let active=true;
    void api<{record:Candidate}>({view:'record',entity,kind,id}).then(({record})=>{
      if(active){setAttached({...record,profileId:query.get("profile") || undefined});setQuestion(old=>old||(kind === "product" ? CUSTOMER_REPLY_TASK : `Review this ${kind}`));}
    }).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[entity]);
  const recoveryKey = `threadflo:intelligence:pending:${auth.user?.id}:${auth.user?.businessId}:${entity}`;
  useEffect(() => {
    try {
      setUnresolved(JSON.parse(sessionStorage.getItem(recoveryKey) || "[]"));
    } catch {
      setUnresolved([]);
    }
  }, [recoveryKey]);
  function remember(id: string, pending: boolean) {
    setUnresolved((old) => {
      const next = pending
        ? Array.from(new Set([...old, id]))
        : old.filter((x) => x !== id);
      sessionStorage.setItem(recoveryKey, JSON.stringify(next));
      return next;
    });
  }
  const live = useRef(true),
    lock = useRef(false),
    abort = useRef(new AbortController()),
    pending = useRef<{
      threadId: string;
      runId: string;
      question: string;
      snapshotId?: string;
      productId?: string;
    } | null>(null),
    newId = useRef(crypto.randomUUID()),
    bottom = useRef<HTMLDivElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => setKeyboard(Boolean(viewport && window.innerHeight - viewport.height > 150));
    viewport?.addEventListener("resize", resize);
    return () => viewport?.removeEventListener("resize", resize);
  }, []);
  const canApprove = ["owner", "admin", "manager"].includes(
    auth.user?.role || s.activeUser.role,
  );
  useEffect(() => {
    live.current = true;
    const controller = new AbortController();
    abort.current = controller;
    return () => {
      live.current = false;
      controller.abort();
    };
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [detail?.runs.length, busy]);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("chat");
    if (!id) return;
    // Each effect owns its read. StrictMode's cancelled first mount must not
    // retain the command lock or prevent the second mount from restoring.
    const controller = new AbortController();
    lock.current = true;
    setBusy(true);
    void api<Detail>({view:"thread",id},undefined,controller.signal).then(v=>{
      if(controller.signal.aborted)return;
      setDetail(v);
      setReportContext(v.runs.slice().reverse().find(r=>r.answer?.report?.id)?.answer?.report||null);
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{
      if(!controller.signal.aborted){lock.current=false;setBusy(false);}
    });
    return ()=>{controller.abort();lock.current=false;};
  }, []);
  async function work(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (live.current) {
        if (e instanceof IntelligenceError && e.status === 403) {
          setDetail(null);
          setInitialReport(null);
          setReportContext(null);
          setAttached(null);
          setApprovals(null);
          setAnswerSave(null);
          setEditing(null);
          setAttach(false);
          setHistory(false);
        }
        setError((e as Error).message);
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  const historyRequest = useRef(0);
  const [historyError, setHistoryError] = useState("");
  const list = useCallback(
    async (offset = 0) => {
      const request = ++historyRequest.current;
      setHistoryError("");
      const v = await api<{ threads: Chat[]; hasMore: boolean }>(
        {
          view: "threads",
          entity,
          search,
          archived: String(archived),
          offset: String(offset),
        },
        undefined,
        abort.current.signal,
      );
      if (live.current && request === historyRequest.current) {
        setThreads((old) => (offset ? [...old, ...v.threads] : v.threads));
        setMore(v.hasMore);
        setHistoryLoaded(true);
      }
    },
    [entity, search, archived],
  );
  useEffect(() => {
    if (!history) return;
    setHistoryLoaded(false);
    const timer = setTimeout(
      () => void list().catch((e) => live.current && setHistoryError(e.message)),
      250,
    );
    return () => {
      clearTimeout(timer);
      // This ref is a request generation, not a DOM node; invalidate late responses.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      historyRequest.current++;
    };
  }, [history, list]);
  async function open(id: string) {
    const v = await api<Detail>(
      { view: "thread", id },
      undefined,
      abort.current.signal,
    );
    if (!live.current) return;
    setDetail(v);
    window.history.replaceState(null, "", `/intelligence?chat=${encodeURIComponent(id)}`);
    setHistory(false);
    setAttached(null);
    setReportContext(
      v.runs
        .slice()
        .reverse()
        .find((r) => r.answer?.report?.id)?.answer?.report || null,
    );
    pending.current = null;
    setUncertain(false);
  }
  function newChat() {
    if (busy) return;
    if (
      question.trim() &&
      !window.confirm("Start a new chat and clear the unsent message?")
    )
      return;
    setDetail(null);
    window.history.replaceState(null, "", "/intelligence");
    setAttached(null);
    setQuestion("");
    setReportContext(null);
    setHistory(false);
    pending.current = null;
    newId.current = crypto.randomUUID();
    setUncertain(false);
    setError("");
  }
  async function ensureChat() {
    if (detail) return detail;
    let chat = await api<Detail>(
      {},
      {
        action: "create",
        id: newId.current,
        entity,
        domain: attached && (!attached.kind || attached.kind === "purchase") ? "purchase" : "business",
        recordId: attached && (!attached.kind || attached.kind === "purchase") ? attached.id : undefined,
        title: (question.trim() || attached?.label || "New chat").slice(0, 100),
      },
      abort.current.signal,
    );
    if(attached?.kind && attached.kind !== "purchase") chat=await api<Detail>({}, {action:"attach",id:chat.chat.id,recordId:attached.id,kind:attached.kind,profileId:attached.profileId});
    if (live.current) {
      setDetail(chat);
      window.history.replaceState(null, "", `/intelligence?chat=${encodeURIComponent(chat.chat.id)}`);
    }
    return chat;
  }
  /** A clarification choice carries structured refinement, so it never depends on re-parsing text. */
  async function sendChoice(choice: { question: string; refine?: { category: string } }) {
    if (!choice.refine) {
      setQuestion(choice.question);
      return;
    }
    const chat = await ensureChat();
    const operation = { threadId: chat.chat.id, runId: crypto.randomUUID(), question: choice.question, refine: choice.refine };
    pending.current = operation;
    try {
      const v = await api<Detail>({}, { action: "message", ...operation }, abort.current.signal);
      if (live.current) {
        setDetail(v);
        pending.current = null;
        setUncertain(false);
      }
    } catch (e) {
      if (live.current) setUncertain(true);
      throw e;
    }
  }
  async function send() {
    if (!question.trim() && !pending.current) return;
    const chat = await ensureChat();
    if (!live.current) return;
    const operation = pending.current || {
      threadId: chat.chat.id,
      runId: crypto.randomUUID(),
      question: question.trim(),
      snapshotId: reportContext?.id,
    };
    pending.current = operation;
    try {
      const v = await api<Detail>(
        {},
        { action: "message", ...operation },
        abort.current.signal,
      );
      if (live.current) {
        setDetail(v);
        setQuestion("");
        pending.current = null;
        setUncertain(false);
      }
    } catch (e) {
      if (live.current) setUncertain(true);
      throw e;
    }
  }
  async function choose(picked: Candidate) {
    // Pickers return a short row; the authorised record carries its state (file) or lifecycle (job).
    const r =
      picked.kind && picked.kind !== "purchase"
        ? { ...(await api<{ record: Candidate }>({ view: "record", entity, kind: picked.kind, id: picked.id })).record, kind: picked.kind }
        : picked;
    if (detail) {
      const v = await api<Detail>(
        {},
        { action: "attach", id: detail.chat.id, recordId: r.id, kind: r.kind || "purchase" },
      );
      if (live.current) setDetail(v);
    }
    if (live.current) {
      setAttached(r);
      setAttach(false);
      if (!question) setQuestion(`Review this ${r.kind || "purchase"}`);
    }
  }
  async function loadRecords(offset = 0, kind = recordKind) {
    setAttach(true);
    const v = await api<{ records: Candidate[]; hasMore: boolean }>({
      view: "records",
      entity,
      search: recordSearch,
      offset: String(offset),
      kind,
    });
    if (live.current) {
      setRecords((old) => (offset ? [...old, ...v.records] : v.records));
      setMoreRecords(v.hasMore);
    }
  }
  async function command(p: Proposal, command: string) {
    const due = p.capability === "production.due_date";
    if (
      due &&
      command === "apply" &&
      !window.confirm(
        `Change the recorded due date to ${(p.after_totals as unknown as { due: string }).due}? Nothing else on the job changes and no message is sent.`,
      )
    )
      return;
    if (command === "request") {
      const { approvers } = await api<{
        approvers: { full_name: string; role: string }[];
      }>({ view: "approvers", entity });
      if (!approvers.length)
        throw Error(
          "No eligible branch approver is configured. Ask your administrator.",
        );
      if (
        !window.confirm(
          `Share only this proposal with the authorised branch approvers: ${approvers.map((a) => `${a.full_name} (${a.role})`).join(", ")}? Your private conversation will not be shared.`,
        )
      )
        return;
    }
    if (
      !due &&
      command === "apply" &&
      !window.confirm(
        "Apply this exact delivery correction? No posting or payment will be made.",
      )
    )
      return;
    if (command === "apply") remember(p.id, true);
    const v =
      command === "status"
        ? await api<{ proposal: Proposal }>({ view: "proposal", id: p.id })
        : await api<{ proposal: Proposal }>(
            {},
            {
              action: "proposal",
              id: p.id,
              command,
              // The secure control approves this exact prepared payload, nothing else.
              expected: due ? p.payload_hash : p.after_document,
            },
          );
    if (live.current) {
      if (
        command === "apply" ||
        !["ready", "awaiting"].includes(v.proposal.status)
      )
        remember(p.id, false);
      setApprovals(
        (old) => old?.map((x) => (x.id === p.id ? v.proposal : x)) || null,
      );
      setDetail((old) =>
        old
          ? {
              ...old,
              proposals: old.proposals.map((x) =>
                x.id === p.id ? v.proposal : x,
              ),
            }
          : old,
      );
    }
  }
  async function manageChat(action: string, value?: boolean) {
    if (!detail) return;
    const v = await api<Detail>(
      {},
      { action, id: detail.chat.id, title, value },
    );
    if (!live.current) return;
    if (action === "delete") {
      setDetail(null);
      pending.current = null;
      newId.current = crypto.randomUUID();
    } else setDetail(v);
    setManage(false);
  }
  function askReport(r: ReportResult, followup?: string) {
    setReportContext(r);
    setInitialReport(r);
    changeTab("Ask");
    setQuestion((q) => followup ? (q ? `${q}\n${followup}` : followup) : q || "Explain this report");
  }
  return (
    <main className={`in-workspace ${keyboard ? "in-keyboard" : ""}`}>
      <input ref={uploadInput} hidden type="file" accept={uploadKind === "purchase_invoice" ? "application/pdf,image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp"} onChange={e => {
        const file=e.target.files?.[0]; e.target.value=""; if(!file)return;
        void work(async()=>{
          if(file.size>4*1024*1024)throw Error("Chat uploads currently support files up to 4 MB. Use Purchase capture for larger source documents.");
          // Uploading stores a private source only. Reading it is a separate, explicit step.
          const form=new FormData();form.set("kind",uploadKind);form.append("files",file);
          const response=await fetch('/api/vision/documents',{method:'POST',body:form});
          const data=await response.json();if(!response.ok)throw Error(data.error||'Upload failed; the file was not attached.');
          await choose({id:data.id,kind:'file',label:file.name,party:'Stored source',stage:'Not analysed'});
        });
      }}/>
      <header className="in-header">
        <button aria-label="Chat history" onClick={() => setHistory(true)}>
          <Menu size={21} />
        </button>
        <div className="in-brand-store"><Link className="tf-wordmark" href="/intelligence">thread<span>flo</span></Link><label><span className="sr-only">Store</span><select aria-label="Intelligence store" value={entity} disabled={busy||uncertain} onChange={e=>{if(!question.trim()||window.confirm('Switch store and clear the unsent message?')){
          if (tab === "Cash") intelligenceURL({ batch: null, case: null }, true);
          workspaceControl.setActiveEntityId(e.target.value);
        }}}>{s.companyEntities.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</select></label></div>
        <button aria-label="New chat" disabled={busy} onClick={newChat}>
          <SquarePen size={21} />
        </button>
      </header>
      <nav className="in-tabs in-experience-tabs" aria-label="Intelligence sections">
        {(["Ask", "Explore", "Map", "Orders", "Product & Stock", "Cash", "Storefront"] as const)
          .filter(section => section !== "Cash" || (cashEnabled && canApprove))
          .filter(section => section !== "Storefront" || storefrontEnabled)
          .map(section => <button key={section} aria-current={tab === section ? "page" : undefined} onClick={() => changeTab(section)}>{section}</button>)}
      </nav>
      {tab === "Ask" && (attached?.kind === "product" || detail?.chat.context?.attachment?.kind === "product") && (() => {
        const selected = attached?.kind === "product" ? attached : detail?.chat.context?.attachment;
        if (!selected) return null;
        const profileId = "profileId" in selected && typeof selected.profileId === "string" ? selected.profileId : undefined;
        return <div className="in-actions"><button type="button" onClick={() => setQuestion(CUSTOMER_REPLY_TASK)}>Prepare customer reply</button>
          {canApprove && process.env.NEXT_PUBLIC_THREADFLO_CREATIVE_LOCAL === "1" && <Link href={`/intelligence/creative?${new URLSearchParams({branch:entity,product:selected.id,...(profileId ? {profile:profileId} : {})})}`}>Create creative project</Link>}
        </div>;
      })()}
      {detail && tab === "Ask" && <button className="in-thread-menu" aria-label="Conversation options" onClick={() => { setTitle(detail.chat.title); setManage(true); }}><span>{detail.chat.title}</span><MoreHorizontal size={18}/></button>}
      {tab==="Ask" && canApprove ? (
              <button
                className="in-row"
                onClick={() =>
                  void work(async () => {
                    const v = await api<{ approvals: Proposal[] }>({
                      view: "approvals",
                      entity,
                    });
                    if (live.current) {
                      setApprovals(v.approvals);
                      setHistory(false);
                    }
                  })
                }
              >
                Shared proposals for approval
              </button>
            ) : null}
      {error && (
        <div className="in-alert" role="alert">
          {error}
          {uncertain && (
            <button disabled={busy} onClick={() => void work(send)}>
              Recover response
            </button>
          )}
        </div>
      )}
      {tab === "Storefront" ? (
        storefrontEnabled
          ? <Storefront key={entity} entity={entity} canReview={["owner", "admin"].includes(auth.user?.role || s.activeUser.role)} />
          : <p role="status" className="in-alert">Storefront investigations are unavailable for this workspace.</p>
      ) : tab === "Cash" ? (
        cashEnabled && canApprove
          ? <CashReconciliation entity={entity} batch={navigation.get("batch")} caseId={navigation.get("case")} />
          : <p role="status" className="in-alert">Cash reconciliation is unavailable for this workspace.</p>
      ) : tab === 'Product & Stock' ? <ProductStock key={entity} entity={entity} canReview={canApprove} canSetPolicy={["owner", "admin"].includes(auth.user?.role || s.activeUser.role)} /> : tab === 'Orders' ? <OrderOperations key={entity} entity={entity} initialOrder={navigation.get('order') ?? undefined} initialCase={navigation.get("case") ?? undefined}/> : tab==='Explore'||tab==='Map'?<ExploreWorkspace entity={entity} view={tab}/>:tab === "Reports" ? (
        <Reports
          entity={entity}
          locations={s.locations.filter((l) => l.company_entity_id === entity)}
          initial={initialReport}
          onAsk={askReport}
        />
      ) : (
        <>
          <div className="in-conversation">
            {!detail?.runs.length && !detail?.proposals.length ? (
              <div className="in-welcome">
                <h1>Ask Threadflo</h1>
                <p>
                  {s.businessGroup.name ||
                    "Your business"}
                  <br />
                  Your business, at your fingertips.
                </p>
                {!detail && <AttentionCards entity={entity} onAsk={q => setQuestion(old => (old.trim() ? old + "\n" + q : q))} />}
              </div>
            ) : (
              <>
                {detail.next && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void work(async () => {
                        const v = await api<Detail>({
                          view: "thread",
                          id: detail.chat.id,
                          before: detail.next!,
                        });
                        if (live.current)
                          setDetail({
                            ...v,
                            runs: [...v.runs, ...detail.runs],
                          });
                      })
                    }
                  >
                    Earlier messages
                  </button>
                )}
                {detail.runs.map((run) => (
                  <div className="in-turn" key={run.id}>
                    <div className="in-question">{run.question}</div>
                    <div className="in-answer">
                      {!run.answer?.customerReply && <p>
                        {run.answer?.text ||
                          (run.status === "running"
                            ? "Reading authorised records…"
                            : "Response interrupted. Check saved proposals before continuing.")}
                      </p>}
                      {run.answer?.customerReply && <div className="in-product-reply">
                        <strong>Prepared customer reply</strong>
                        <p>{run.answer.customerReply.text || "No reviewed facts support a reply for this product."}</p>
                        {run.answer.customerReply.text && <CopyReply text={run.answer.customerReply.text} />}
                        <details><summary>Sources and missing information</summary>
                          {run.answer.productEvidence?.profile && <p>Passport revision {run.answer.productEvidence.profile.revision} · {run.answer.productEvidence.profile.scope.scope}</p>}
                          {run.answer.customerReply.facts.map(fact => {
                            const source = run.answer?.productEvidence?.fields.find(field => field.reviewed?.id === fact.observationId)?.reviewed;
                            return <p key={fact.observationId}>{fact.text}<br /><small>Observation {fact.observationId}
                              {source?.reviewedAt ? ` · Reviewed ${new Date(source.reviewedAt).toLocaleDateString()}` : ""}
                              {source?.refs.length ? ` · ${source.refs.map(ref => ref.id).join(", ")}` : ""}</small></p>;
                          })}
                          {run.answer.productEvidence && <Link href={`/products/${run.answer.productEvidence.product.id}/passport`}>Open source passport</Link>}
                          {run.answer.customerReply.missing.map(item => <p key={item}>{item}</p>)}
                        </details>
                      </div>}
                      {run.answer?.provider && (
                        <small className="in-muted">
                          {run.answer.provider}
                        </small>
                      )}
                      {['failed','interrupted'].includes(run.status)&&<button className="in-pill" disabled={busy} onClick={()=>setQuestion(old=>old.trim()?old+'\n'+run.question:run.question)}>Retry question</button>}
                      {run.status==='running'&&<button className="in-pill" disabled={busy} onClick={()=>void work(()=>open(detail.chat.id))}>Check response</button>}
                      {run.answer?.choices?.map((choice) => (
                        <button
                          key={choice.label}
                          className="in-pill"
                          disabled={busy}
                          onClick={() =>
                            choice.refine
                              ? void work(() => sendChoice(choice))
                              : setQuestion(choice.question)
                          }
                        >
                          {choice.label}
                        </button>
                      ))}
                      <small className="in-muted">
                        {new Date(run.created_at).toLocaleString()}
                      </small>
                      {run.answer?.candidates?.map((r) => (
                        <button
                          key={r.id}
                          disabled={busy}
                          className="in-row"
                          onClick={() => void work(() => choose(r))}
                        >
                          <span>
                            {r.label}
                            <small>
                              {r.party} · {r.stage}
                            </small>
                          </span>
                          <span>
                            {r.total === undefined ? "" : money(r.total)}
                            <ChevronRight size={16} />
                          </span>
                        </button>
                      ))}
                      {run.answer?.hasMore && (
                        <p>
                          More matches exist. Refine your question or attach the
                          exact record.
                        </p>
                      )}
                      {run.answer?.totals && (
                        <dl>
                          {Object.entries(run.answer.totals).map(([k, v]) => (
                            <div className="in-row" key={k}>
                              <dt>{k}</dt>
                              <dd>{money(v)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      {run.answer?.nonAi && <small className="in-muted">Not an AI answer · the assistant was unavailable</small>}
                      {run.answer?.redacted && <small className="in-muted">{run.answer.redacted}</small>}
                      {run.answer?.records?.map(r => <Link className="in-row" key={r.id} href={r.href}><span>{r.label}<small>{r.detail}</small></span>{r.amount !== undefined && <strong>{money(r.amount)}</strong>}<ChevronRight size={18}/></Link>)}
                      {(run.answer?.document || run.answer?.fields || run.answer?.comparison) && <DocumentAnswer answer={run.answer} />}
                      {run.answer?.insights?.filter(i => !hiddenInsights.includes(i.id)).map(i => (
                        <InsightCard
                          key={i.id}
                          insight={i}
                          busy={busy}
                          onAsk={q => setQuestion(q)}
                          onState={(id, next) => void work(async () => {
                            await api({}, { action: "insight-state", entity, id, state: next, days: 7 });
                            setHiddenInsights(old => [...old, id]);
                          })}
                        />
                      ))}
                      {!!run.answer?.coverage?.length && (
                        <details className="in-evidence">
                          <summary>Checks that could not run</summary>
                          {run.answer.coverage.map(c => <p key={c.title}>{c.title}: {c.detail}</p>)}
                        </details>
                      )}
                      {!!run.answer?.disabledRules?.length && (
                        <details className="in-evidence">
                          <summary>Checks not available yet</summary>
                          {run.answer.disabledRules.map(r => <p key={r.title}>{r.title}: {r.blocker}</p>)}
                        </details>
                      )}
                      {run.answer?.sourceRecords && (
                        <div>
                          {run.answer.sourceRecords.map((r, i) => (
                            <Link className="in-row" key={r.id + i} href={r.href}>
                              <span>{r.label}<small>{r.detail}</small></span>
                              {r.amount !== undefined && <strong>{money(r.amount)}</strong>}
                            </Link>
                          ))}
                        </div>
                      )}
                      {run.answer?.saveOffer && (
                        <button
                          className="in-pill"
                          disabled={busy}
                          onClick={() => {
                            setAnswerSave({ definition: run.answer!.saveOffer!.definition, title: run.answer!.saveOffer!.title } as ReportResult);
                            setReportName(run.answer!.saveOffer!.title);
                          }}
                        >
                          Save report…
                        </button>
                      )}
                      {run.answer?.report && (
                        <ReportView
                          result={run.answer.report}
                          onAsk={() => askReport(run.answer!.report!)}
                          onOpen={() => {
                            setInitialReport(run.answer!.report!);
                            changeTab("Reports");
                          }}
                          onSave={() => {
                            setAnswerSave(run.answer!.report!);
                            setReportName(run.answer!.report!.title);
                          }}
                        />
                      )}
                      {detail.proposals
                        .filter((p) => p.id === run.answer?.proposalId)
                        .map((p) => (
                          <AnyProposal
                            key={p.id}
                            proposal={p}
                            uncertain={unresolved.includes(p.id)}
                            busy={busy}
                            canApprove={canApprove}
                            onCommand={(p, c) => void work(() => command(p, c))}
                            onEdit={(p) => {
                              if (p.capability === "production.due_date") {
                                setDueEdit({ jobId: p.record_id!, label: String(p.before_document?.reference || "Job"), proposalId: p.id });
                                setDueDate((p.after_totals as unknown as { due: string }).due);
                                return;
                              }
                              setEditing(p);
                              setAmount(String(p.after_totals.delivery));
                            }}
                          />
                        ))}
                    </div>
                  </div>
                ))}
                {detail.proposals
                  .filter(
                    (p) =>
                      !detail.runs.some((r) => r.answer?.proposalId === p.id),
                  )
                  .map((p) => (
                    <AnyProposal
                      key={p.id}
                      proposal={p}
                      uncertain={unresolved.includes(p.id)}
                      busy={busy}
                      canApprove={canApprove}
                      onCommand={(p, c) => void work(() => command(p, c))}
                      onEdit={(p) => {
                        if (p.capability === "production.due_date") {
                          setDueEdit({ jobId: p.record_id!, label: String(p.before_document?.reference || "Job"), proposalId: p.id });
                          setDueDate((p.after_totals as unknown as { due: string }).due);
                          return;
                        }
                        setEditing(p);
                        setAmount(String(p.after_totals.delivery));
                      }}
                    />
                  ))}
              </>
            )}
            {busy && <p role="status">Working…</p>}
            <div ref={bottom} />
          </div>
          <div className="in-composer-wrap">
            {!detail?.runs.length && (
              <div className="in-suggestions">
                <span className="in-muted">Try asking</span>
                {[
                  "How are sales this month?",
                  "Which items haven't sold in the last 60 days?",
                  "What payments are due?",
                  "Show jobs in progress",
                ].map((q) => (
                  <button
                    key={q}
                    onClick={() =>
                      setQuestion((old) => (old.trim() ? old + "\n" + q : q))
                    }
                  >
                    {q}<ArrowRight size={15}/>
                  </button>
                ))}
              </div>
            )}
            {(attached || detail?.chat.record_id || detail?.chat.context?.attachment) && (() => {
              const info = (attached || detail?.chat.context?.attachment || null) as Candidate | null;
              return (
              <div className="in-context">
                <span>
                  Record attached ·{" "}
                  {attached?.label ||
                    detail?.chat.context?.recordLabel ||
                    detail?.chat.context?.attachment?.label ||
                    detail?.chat.record_id}
                  {info?.kind === "file" && info.state && <span className={`in-chip in-chip-${info.state}`}>{info.detail?.split(" · ")[0] || info.state}</span>}
                </span>
                {info?.kind === "file" && info.state === "uploaded" && info.documentKind === "purchase_invoice" && (
                  <button
                    disabled={busy || uncertain}
                    onClick={() => void work(async () => {
                      const v = await api<{ record: Candidate }>({}, { action: "analyse-document", entity, id: info.id });
                      if (live.current) setAttached({ ...v.record, kind: "file" });
                    })}
                  >
                    Read this document
                  </button>
                )}
                {info?.kind === "file" && ["queued", "processing", "uploaded"].includes(info.state || "") && (
                  <button
                    disabled={busy}
                    onClick={() => void work(async () => {
                      const v = await api<{ record: Candidate }>({ view: "record", entity, kind: "file", id: info.id });
                      if (live.current) setAttached({ ...v.record, kind: "file" });
                    })}
                  >
                    Check status
                  </button>
                )}
                {info?.kind === "job" && info.status === "active" && (
                  <button
                    disabled={busy || uncertain}
                    onClick={() => {
                      setDueEdit({ jobId: info.id, label: info.label });
                      setDueDate(info.due && info.due >= new Date().toISOString().slice(0, 10) ? info.due : "");
                    }}
                  >
                    Change due date
                  </button>
                )}
                <button
                  aria-label="Remove record attachment"
                  disabled={busy || uncertain}
                  onClick={() =>
                    void work(async () => {
                      if (detail) {
                        const v = await api<Detail>(
                          {},
                          {
                            action: "attach",
                            id: detail.chat.id,
                            recordId: null,
                          },
                        );
                        if (live.current) setDetail(v);
                      }
                      setAttached(null);
                    })
                  }
                >
                  <X size={14} />
                </button>
              </div>
              );
            })()}
            {reportContext && (
              <p className="in-context">
                {reportContext.title} · snapshot{" "}
                {new Date(reportContext.asOf).toLocaleDateString()}{" "}
                <button
                  aria-label="Remove report context"
                  onClick={() => setReportContext(null)}
                >
                  <X size={14} />
                </button>
              </p>
            )}
            {detail?.chat.archived ? (
              <p>
                Archived conversation. Unarchive using its title to continue.
              </p>
            ) : (
              <form
                className="in-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void work(send);
                }}
              >
                <button
                  type="button"
                  aria-label="Attach to this conversation"
                  disabled={busy}
                  onClick={() => setAttachmentMenu(true)}
                >
                  <Plus size={21} />
                </button>
                <textarea
                  aria-label="Ask about your business"
                  placeholder="Ask about your business…"
                  value={question}
                  maxLength={4000}
                  disabled={busy || uncertain}
                  rows={1}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      if (question.trim() && !busy) void work(send);
                    }
                  }}
                />
                <button
                  className="in-send"
                  aria-label="Send question"
                  disabled={busy || !question.trim() || uncertain}
                >
                  <ArrowUp size={20} />
                </button>
              </form>
            )}
          </div>
        </>
      )}
      {history && (
        <HistoryDrawer onClose={() => setHistory(false)}>
          <div className="in-drawer">
            <button className="in-row" onClick={newChat}><Plus size={18}/> New chat</button>
            <input
              aria-label="Search chats"
              placeholder="Search conversations…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              className="in-row"
              onClick={() => {
                changeTab("Reports");
                setHistory(false);
              }}
            >
              Reports <ChevronRight size={18} />
            </button>
            <div className="in-history-switch"><button aria-pressed={!archived} onClick={()=>setArchived(false)}>Recent conversations</button><button aria-pressed={archived} onClick={()=>setArchived(true)}>Archived conversations</button></div>
            {historyError ? <p role="alert">{historyError} <button onClick={()=>void list().catch(e=>setHistoryError(e.message))}>Retry conversations</button></p> : !historyLoaded ? (
              <p role="status">Loading conversations…</p>
            ) : (
              !threads.length && <p>No conversations here yet.</p>
            )}
            {historyLoaded && threads.map((t, i) => (
              <div key={t.id}>
                {(i === 0 || threads[i - 1].pinned !== t.pinned) && (
                  <h3 className="in-eyebrow">
                    {t.pinned ? "Pinned" : "Recent"}
                  </h3>
                )}
                <div className="in-history-row"><button
                  className="in-row"
                  aria-current={detail?.chat.id===t.id?"page":undefined}
                  onClick={() => void work(() => open(t.id))}
                >
                  <span>{t.title}<small>{new Date(t.updated_at).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</small></span>
                  <ChevronRight size={16} />
                </button><button aria-label={`Options for ${t.title}`} disabled={busy} onClick={()=>void work(async()=>{await open(t.id);setTitle(t.title);setManage(true);})}><MoreHorizontal size={18}/></button></div>
              </div>
            ))}
            {more && (
              <button onClick={() => void work(() => list(threads.length))}>
                Older chats
              </button>
            )}
            <p className="in-muted">Conversations are private to your account and business.</p>
          </div>
        </HistoryDrawer>
      )}
      {approvals && (
        <Sheet title="Shared proposals" onClose={() => setApprovals(null)}>
          <p>
            Only the proposal is shared. Private conversations remain private.
          </p>
          {!approvals.length && <p>No proposals await approval.</p>}
          {approvals.map((p) => (
            <AnyProposal
              key={p.id}
              proposal={p}
              uncertain={unresolved.includes(p.id)}
              canApprove={canApprove}
              busy={busy}
              owned={p.requester === (auth.user?.id || s.activeUser.id)}
              onCommand={(p, c) => void work(() => command(p, c))}
              onEdit={(p) => {
                setEditing(p);
                setAmount(String(p.after_totals.delivery));
                setApprovals(null);
              }}
            />
          ))}
        </Sheet>
      )}
      {attachmentMenu && <Sheet title="Attach to this conversation" onClose={() => setAttachmentMenu(false)}>
        {([{kind:"purchase",label:"Purchase or invoice",description:"Attach a purchase record",Icon:FileText},{kind:"product",label:"Product",description:"Attach an item from your catalogue",Icon:Package},{kind:"sale",label:"Sales record",description:"Attach a recorded sale",Icon:ShoppingBag},{kind:"job",label:"Production job",description:"Attach a job or work order",Icon:Scissors}] as const).map(({kind,label,description,Icon}) => <button key={kind} className="in-row" onClick={() => {setRecordKind(kind);setRecords([]);setAttachmentMenu(false);void work(()=>loadRecords(0,kind));}}><Icon size={22}/><span>{label}<small>{description}</small></span><ChevronRight size={18}/></button>)}
        <button className="in-row" onClick={()=>{setAttachmentMenu(false);setUploadKind("purchase_invoice");setTimeout(()=>uploadInput.current?.click());}}><Upload size={22}/><span>Upload an invoice or bill<small>PDF or photo · stored privately; you choose when to read it</small></span></button>
        <button className="in-row" onClick={()=>{setAttachmentMenu(false);setUploadKind("product_photo");setTimeout(()=>uploadInput.current?.click());}}><Camera size={22}/><span>Upload a product photo<small>Stored as a source · not analysed automatically</small></span></button>
      </Sheet>}
      {attach && (
        <Sheet title={`Attach ${recordKind === "job" ? "production job" : recordKind}`} onClose={() => setAttach(false)}>
          {error && (
            <p role="alert" className="in-alert">
              Attachment failed: {error}
            </p>
          )}
          <div className="in-settings">
            <input
              aria-label="Search records"
              placeholder="Name or reference"
              value={recordSearch}
              onChange={(e) => setRecordSearch(e.target.value)}
            />
            <button
              disabled={busy}
              onClick={() => void work(() => loadRecords())}
            >
              Search records
            </button>
            <p>
              Attach an existing authorised record. This does not change it.
            </p>
            {records
              .filter((r) =>
                `${r.label} ${r.party}`
                  .toLowerCase()
                  .includes(recordSearch.toLowerCase()),
              )
              .map((r) => (
                <button
                  key={r.id}
                  className="in-row"
                  disabled={busy}
                  onClick={() => void work(() => choose({...r,kind:recordKind}))}
                >
                  <span>
                    {r.label}
                    <small>
                      {r.party} · {r.stage}
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              ))}
            {!busy && !records.length && <p>No matching authorised records.</p>}
            {moreRecords && (
              <button
                disabled={busy}
                onClick={() => void work(() => loadRecords(records.length))}
              >
                More records
              </button>
            )}
          </div>
        </Sheet>
      )}
      {manage && detail && (
        <Sheet title="Conversation" onClose={() => setManage(false)}>
          <div className="in-settings">
            <label>
              Name
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
              />
            </label>
            <button
              disabled={busy || !title.trim()}
              onClick={() => void work(() => manageChat("rename"))}
            >
              Rename
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void work(() => manageChat("pin", !detail.chat.pinned))
              }
            >
              {detail.chat.pinned ? "Unpin" : "Pin"}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void work(() => manageChat("archive", !detail.chat.archived))
              }
            >
              {detail.chat.archived ? "Unarchive" : "Archive"}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    "Delete this conversation? Unapplied proposals become unusable; financial audit remains.",
                  )
                )
                  void work(() => manageChat("delete"));
              }}
            >
              Delete conversation
            </button>
          </div>
        </Sheet>
      )}
      {answerSave && (
        <Sheet title="Save report" onClose={() => setAnswerSave(null)}>
          <div className="in-settings">
            <label>
              Name
              <input
                value={reportName}
                onChange={(e) => setReportName(e.target.value)}
                maxLength={160}
              />
            </label>
            <p>
              The same filters, measure and period will be saved. Rolling dates
              remain rolling.
            </p>
            <button
              disabled={busy || !reportName.trim()}
              className="in-primary"
              onClick={() =>
                void work(async () => {
                  await api(
                    {},
                    {
                      action: "save-report",
                      id: crypto.randomUUID(),
                      entity,
                      title: reportName,
                      definition: answerSave.definition,
                    },
                  );
                  setAnswerSave(null);
                })
              }
            >
              Save report
            </button>
          </div>
        </Sheet>
      )}
      {editing && (
        <Sheet title="Edit proposal" onClose={() => setEditing(null)}>
          {error && (
            <p role="alert" className="in-alert">
              {error}
            </p>
          )}
          <div className="in-settings">
            <label>
              Delivery charge
              <input
                inputMode="decimal"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <p>Creates a new preview. This does not edit the live purchase.</p>
            <button
              disabled={busy || amount.trim() === ""}
              className="in-primary"
              onClick={() =>
                void work(async () => {
                  await api(
                    {},
                    {
                      action: "refresh",
                      id: editing.id,
                      amount: Number(amount),
                    },
                  );
                  if (detail) await open(detail.chat.id);
                  setEditing(null);
                })
              }
            >
              Review revised proposal
            </button>
          </div>
        </Sheet>
      )}
      {dueEdit && (
        <Sheet title="Change due date" onClose={() => setDueEdit(null)}>
          {error && (
            <p role="alert" className="in-alert">
              {error}
            </p>
          )}
          <div className="in-settings">
            <p>{dueEdit.label}</p>
            <label>
              New due date
              <input type="date" value={dueDate} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setDueDate(e.target.value)} />
            </label>
            <p>Prepares a change for you to review. Nothing changes on the job until you apply it.</p>
            <button
              className="in-primary"
              disabled={busy || !dueDate}
              onClick={() =>
                void work(async () => {
                  const chat = await ensureChat();
                  if (dueEdit.proposalId) await api({}, { action: "refresh", id: dueEdit.proposalId, due: dueDate });
                  else await api({}, { action: "prepare-due-date", threadId: chat.chat.id, jobId: dueEdit.jobId, due: dueDate });
                  await open(chat.chat.id);
                  setDueEdit(null);
                })
              }
            >
              Review change
            </button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
