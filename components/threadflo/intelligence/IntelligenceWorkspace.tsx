"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, Menu, Plus, SquarePen, X, ChevronRight } from "lucide-react";
import { useWorkspaceBootstrap, type Bootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import { Sheet, money } from "../ui";
import { PROPOSAL_LABELS, type Totals } from "@/lib/intelligence/workspace";
import type { ReportResult } from "@/lib/intelligence/reports";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { api, IntelligenceError } from "./client";
import { Reports, ReportView } from "./Reports";
import "./intelligence.css";
import {captureJSON} from '@/lib/smart-capture/client';
type Chat = {
  context?: { recordLabel?: string };
  id: string;
  title: string;
  domain: string;
  record_id: string | null;
  pinned: boolean;
  archived: boolean;
  updated_at: string;
};
type Candidate = {
  id: string;
  label: string;
  party: string;
  stage: string;
  total?: number;
};
type Proposal = {
  basis?: { kind: string; page?: number | null; amount?: number };
  id: string;
  status: string;
  requester: string;
  purchase_id: string;
  after_document: VoucherDocument;
  before_totals: Totals;
  after_totals: Totals;
  expires_at: string;
  result?: unknown;
};
type Run = {
  id: string;
  question: string;
  created_at: string;
  status: string;
  answer?: {
    text: string;
    provider?: string;
    proposalId?: string;
    report?: ReportResult;
    totals?: Totals;
    candidates?: Candidate[];
    hasMore?: boolean;
    choices?: { label: string; question: string }[];
  };
};
type Detail = {
  chat: Chat;
  runs: Run[];
  proposals: Proposal[];
  next: string | null;
};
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
      <h3>Update delivery charge</h3>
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
export default function IntelligenceWorkspace() {
  const bootstrap = useWorkspaceBootstrap(),
    auth = useAuth();
  if(bootstrap.error)return <section className="in-workspace"><h1>Intelligence</h1><p role="alert">{bootstrap.error}</p><button onClick={bootstrap.retry}>Retry branch loading</button></section>;
  if(!bootstrap.data)return <section className="in-workspace"><h1>Intelligence</h1><p role="status">Loading your branch…</p></section>;
  return (
    <Workspace
      key={`${auth.user?.id}|${auth.user?.businessId}|${bootstrap.data.activeEntityId}`}
      workspace={bootstrap.data}
    />
  );
}
function Workspace({workspace}:{workspace:Bootstrap}) {
  const s = {activeEntityId:workspace.activeEntityId,activeUser:workspace.user,locations:workspace.locations,companyEntities:workspace.entities,businessGroup:workspace.business},
    auth = useAuth(),
    entity = s.activeEntityId;
  const [tab, setTab] = useState<"Ask" | "Reports">("Ask"),
    [detail, setDetail] = useState<Detail | null>(null),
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
    [records, setRecords] = useState<Candidate[]>([]),
    [moreRecords, setMoreRecords] = useState(false),
    [recordSearch, setRecordSearch] = useState(""),
    [attached, setAttached] = useState<Candidate | null>(null),
    [manage, setManage] = useState(false),
    [title, setTitle] = useState(""),
    [editing, setEditing] = useState<Proposal | null>(null),
    [amount, setAmount] = useState(""),
    [initialReport, setInitialReport] = useState<ReportResult | null>(null),
    [reportContext, setReportContext] = useState<ReportResult | null>(null),
    [uncertain, setUncertain] = useState(false);
  const [approvals, setApprovals] = useState<Proposal[] | null>(null);
  const [answerSave, setAnswerSave] = useState<ReportResult | null>(null),
    [reportName, setReportName] = useState("");
  const [unresolved, setUnresolved] = useState<string[]>([]);
  useEffect(()=>{const productId=new URLSearchParams(window.location.search).get('product');if(!productId)return;let active=true;void captureJSON(`/api/products/${encodeURIComponent(productId)}/passport`).then(r=>{const product=r.product as {id:string;title:string;code:string;entity:string};if(active){if(product.entity!==entity){setError('Select the product’s branch before asking about it.');return;}setQuestion(old=>old||`About product ${product.title} (${product.code}), exact product ID ${product.id}: `);}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[entity]);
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
  const list = useCallback(
    async (offset = 0) => {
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
      if (live.current) {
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
      () => void list().catch((e) => live.current && setError(e.message)),
      250,
    );
    return () => clearTimeout(timer);
  }, [history, list]);
  async function open(id: string) {
    const v = await api<Detail>(
      { view: "thread", id },
      undefined,
      abort.current.signal,
    );
    if (!live.current) return;
    setDetail(v);
    setHistory(false);
    setTab("Ask");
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
    setAttached(null);
    setQuestion("");
    setReportContext(null);
    setHistory(false);
    setTab("Ask");
    pending.current = null;
    newId.current = crypto.randomUUID();
    setUncertain(false);
    setError("");
  }
  async function send() {
    if (!question.trim() && !pending.current) return;
    let chat = detail;
    if (!chat) {
      chat = await api<Detail>(
        {},
        {
          action: "create",
          id: newId.current,
          entity,
          domain: attached ? "purchase" : "business",
          recordId: attached?.id,
          title: question.trim().slice(0, 100),
        },
        abort.current.signal,
      );
      if (!live.current) return;
      setDetail(chat);
    }
    const operation = pending.current || {
      threadId: chat.chat.id,
      runId: crypto.randomUUID(),
      question: question.trim(),
      snapshotId: reportContext?.id,
      productId:new URLSearchParams(window.location.search).get('product')||undefined,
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
  async function choose(r: Candidate) {
    if (detail) {
      const v = await api<Detail>(
        {},
        { action: "attach", id: detail.chat.id, recordId: r.id },
      );
      if (live.current) setDetail(v);
    }
    if (live.current) {
      setAttached(r);
      setAttach(false);
      if (!question) setQuestion("Review this purchase");
    }
  }
  async function loadRecords(offset = 0) {
    setAttach(true);
    const v = await api<{ records: Candidate[]; hasMore: boolean }>({
      view: "records",
      entity,
      search: recordSearch,
      offset: String(offset),
    });
    if (live.current) {
      setRecords((old) => (offset ? [...old, ...v.records] : v.records));
      setMoreRecords(v.hasMore);
    }
  }
  async function command(p: Proposal, command: string) {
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
              expected: p.after_document,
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
  function askReport(r: ReportResult) {
    setReportContext(r);
    setInitialReport(r);
    setTab("Ask");
    setQuestion((q) => q || "Explain this report");
  }
  return (
    <main className="in-workspace">
      <header className="in-header">
        <button aria-label="Chat history" onClick={() => setHistory(true)}>
          <Menu size={21} />
        </button>
        <button
          className="in-chat-title"
          disabled={!detail}
          onClick={() => {
            setTitle(detail?.chat.title || "");
            setManage(true);
          }}
        >
          {detail?.chat.title || "Intelligence"}
          {detail ? "⌄" : ""}
        </button>
        <button aria-label="New chat" disabled={busy} onClick={newChat}>
          <SquarePen size={21} />
        </button>
      </header>
      <nav className="in-tabs" aria-label="Intelligence sections">
        <button
          aria-current={tab === "Ask" ? "page" : undefined}
          onClick={() => setTab("Ask")}
        >
          Ask
        </button>
        <button
          aria-current={tab === "Reports" ? "page" : undefined}
          onClick={() => setTab("Reports")}
        >
          Reports
        </button>
      </nav>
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
      {tab === "Reports" ? (
        <Reports
          entity={entity}
          locations={s.locations.filter((l) => l.company_entity_id === entity)}
          initial={initialReport}
          onAsk={askReport}
        />
      ) : (
        <>
          <div className="in-conversation">
            {!detail?.runs.length ? (
              <div className="in-welcome">
                <h1>What would you like to know?</h1>
                <p>
                  {s.companyEntities.find((e) => e.id === entity)?.name ||
                    "Your business"}
                  <br />
                  We’ll work it out together.
                </p>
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
                      <p>
                        {run.answer?.text ||
                          (run.status === "running"
                            ? "Reading authorised records…"
                            : "Response interrupted. Check saved proposals before continuing.")}
                      </p>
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
                          onClick={() => setQuestion(choice.question)}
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
                      {run.answer?.report && (
                        <ReportView
                          result={run.answer.report}
                          onAsk={() => askReport(run.answer!.report!)}
                          onOpen={() => {
                            setInitialReport(run.answer!.report!);
                            setTab("Reports");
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
                          <ProposalCard
                            key={p.id}
                            proposal={p}
                            uncertain={unresolved.includes(p.id)}
                            busy={busy}
                            canApprove={canApprove}
                            onCommand={(p, c) => void work(() => command(p, c))}
                            onEdit={(p) => {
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
                    <ProposalCard
                      key={p.id}
                      proposal={p}
                      uncertain={unresolved.includes(p.id)}
                      busy={busy}
                      canApprove={canApprove}
                      onCommand={(p, c) => void work(() => command(p, c))}
                      onEdit={(p) => {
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
                {[
                  "How are sales this month?",
                  "What payments are due?",
                  "Show jobs in progress",
                ].map((q) => (
                  <button
                    key={q}
                    onClick={() =>
                      setQuestion((old) => (old.trim() ? old + "\n" + q : q))
                    }
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
            {(attached || detail?.chat.record_id) && (
              <p className="in-context">
                Purchase attached ·{" "}
                {attached?.label ||
                  detail?.chat.context?.recordLabel ||
                  detail?.chat.record_id}
                <button
                  aria-label="Remove purchase attachment"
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
              </p>
            )}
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
                  aria-label="Attach existing purchase"
                  disabled={busy}
                  onClick={() => void work(loadRecords)}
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
            <small className="in-disclaimer">
              Check important details. Nothing changes without your approval.
            </small>
          </div>
        </>
      )}
      {history && (
        <Sheet title="Your chats" onClose={() => setHistory(false)}>
          <div className="in-drawer">
            <input
              aria-label="Search chats"
              placeholder="Search chats"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button className="in-row" onClick={newChat}>
              ＋ New chat
            </button>
            <button
              className="in-row"
              onClick={() => {
                setTab("Reports");
                setHistory(false);
              }}
            >
              Reports <ChevronRight size={18} />
            </button>
            <label>
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => setArchived(e.target.checked)}
              />{" "}
              Archived
            </label>
            {canApprove && (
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
            )}
            {!historyLoaded ? (
              <p role="status">Loading conversations…</p>
            ) : (
              !threads.length && <p>No conversations here yet.</p>
            )}
            {threads.map((t, i) => (
              <div key={t.id}>
                {(i === 0 ||
                  threads[i - 1].updated_at.slice(0, 10) !==
                    t.updated_at.slice(0, 10)) && (
                  <h3 className="in-eyebrow">
                    {new Date(t.updated_at).toLocaleDateString()}
                  </h3>
                )}
                <button
                  className="in-row"
                  onClick={() => void work(() => open(t.id))}
                >
                  {t.pinned ? "• " : ""}
                  {t.title}
                  <ChevronRight size={16} />
                </button>
              </div>
            ))}
            {more && (
              <button onClick={() => void work(() => list(threads.length))}>
                Older chats
              </button>
            )}
            <footer>
              <strong>{s.businessGroup.name}</strong>
              <p>{s.companyEntities.find((e) => e.id === entity)?.name}</p>
              <Link href="/">Switch branch</Link>
              <p className="in-muted">
                Conversations are private to your account and business.
              </p>
            </footer>
          </div>
        </Sheet>
      )}
      {approvals && (
        <Sheet title="Shared proposals" onClose={() => setApprovals(null)}>
          <p>
            Only the proposal is shared. Private conversations remain private.
          </p>
          {!approvals.length && <p>No proposals await approval.</p>}
          {approvals.map((p) => (
            <ProposalCard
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
      {attach && (
        <Sheet title="Attach a purchase" onClose={() => setAttach(false)}>
          {error && (
            <p role="alert" className="in-alert">
              Attachment failed: {error}
            </p>
          )}
          <div className="in-settings">
            <input
              aria-label="Search purchases"
              placeholder="Reference or supplier"
              value={recordSearch}
              onChange={(e) => setRecordSearch(e.target.value)}
            />
            <button
              disabled={busy}
              onClick={() => void work(() => loadRecords())}
            >
              Search purchases
            </button>
            <p>
              Attach an existing authorised purchase. This does not scan, create
              or post an invoice.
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
                  onClick={() => void work(() => choose(r))}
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
            {!records.length && <p>No received purchase records available.</p>}
            {moreRecords && (
              <button
                disabled={busy}
                onClick={() => void work(() => loadRecords(records.length))}
              >
                More purchases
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
    </main>
  );
}
