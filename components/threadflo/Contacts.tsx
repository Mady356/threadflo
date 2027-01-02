"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { ExternalParty } from "@/lib/os-types";
import { amount, approvedCharges, charges, payable, jobReceiptReference, type Job } from "@/lib/production/workspace";
import { purchaseQuantityText, type PurchaseRecordSummary } from "@/lib/threadflo/purchase-worklist";
import { contactGstStatus } from "@/lib/threadflo/contact-gst";
import { formatAccountingDate } from "@/lib/format";
import { gstStates } from "@/lib/tax/states";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { MoreSurface } from "./MoreSurface";
import { WorkerAdvances, type WorkerAdvance } from "./production/WorkerAdvances";
import { WorkerPayment, WorkerPaymentReceipt, validReceipt, type PostedPayment } from "./production/WorkerPayment";
import { ContactEditor } from "./ContactEditor";
import { SupplierDeliveries } from "./checks/SupplierDeliveries";
import { SlotLines } from "./agents/slots";
import { WorkerPieces } from "./checks/WorkerPieces";
import {
  ActionLink,
  Button,
  DirectoryRecord,
  IconButton,
  NewAction,
  SearchInput,
  money,
} from "./ui";
const recordedCode = (party: ExternalParty) =>
  party.supplier_code || String(party.metadata?.supplier_code || "");
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
export function Contacts({ kind }: { kind: "suppliers" | "karigars" }) {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedContacts
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${kind}`}
      kind={kind}
      entity={entity}
    />
  );
}
function ScopedContacts({
  kind,
  entity,
}: {
  kind: "suppliers" | "karigars";
  entity: string;
}) {
  const router = useRouter();
  const params = useSearchParams(),
    [query, setQuery] = useState(params.get("q") || ""),
    [rows, setRows] = useState<ExternalParty[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [canWrite, setCanWrite] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/workspace/contacts?${new URLSearchParams({ entity, kind, q: query, offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw Error(body.error || "Contacts unavailable.");
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: ExternalParty) =>
                        !old.some((prior) => prior.id === row.id),
                    ),
                  ]
                : body.rows,
            );
            setNext(body.next ?? null);
            setCanWrite(Boolean(body.canWrite));
          }
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, entity, query, offset, attempt]);
  function changeQuery(value: string) {
    setQuery(value);
    setRows([]);
    setOffset(0);
    setNext(null);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search,
    );
  }
  const context = `/more/${kind}${query ? `?${new URLSearchParams({ q: query })}` : ""}`;
  return (
    <MoreSurface
      title={kind === "suppliers" ? "Suppliers" : "Job workers"}
      node={kind === "suppliers" ? "2655:6811" : query ? "2965:35549" : "2642:6365"}
      action={canWrite ? <NewAction onClick={() => setAdding(true)} /> : null}
    >
      <div className="more-contact-search">
        <SearchInput
          onChange={changeQuery}
          value={query}

          placeholder="Search name, phone or code"
        />
        {query && (
          <IconButton
            icon="return-close"
            surface="inset"
            label="Clear search"
            onClick={() => changeQuery("")}
          />
        )}
      </div>
      {loading ? <p role="status">Loading contacts…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry contacts
          </Button>
        </p>
      ) : null}
      <div>
        {!error
          ? rows.map((party) => (
              <DirectoryRecord
                key={party.id}
                name={party.name}
                href={`/more/parties/${party.id}?return=${encodeURIComponent(context)}`}
                detail={
                  kind === "suppliers"
                    ? [
                        gstStates[String(party.metadata?.stateCode || "")] ||
                          party.location,
                        recordedCode(party),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : [
                        Array.isArray(party.metadata?.workTypes)
                          ? party.metadata.workTypes.join(", ")
                          : "",
                        recordedCode(party),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                }
              />
            ))
          : null}
      </div>
      {!loading && !error && !rows.length ? (
        <p>{query ? "No matching contacts." : "No contacts yet."}</p>
      ) : null}
      {next !== null && !error ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Load more contacts
        </Button>
      ) : null}
      {adding ? (
        <ContactEditor
          kind={kind}
          knownContacts={rows}
          onSaved={(party) => {
            setAdding(false);
            router.push(
              `/more/parties/${party.id}?return=${encodeURIComponent(context)}${kind === "karigars" ? "&created=1" : ""}`,
            );
          }}
          onClose={() => {
            setAdding(false);
            setOffset(0);
            setAttempt((n) => n + 1);
          }}
        />
      ) : null}
    </MoreSurface>
  );
}
type AccountEntry = {
  purchaseSummary?: PurchaseRecordSummary;
  key: string;
  kind: string;
  invoice_id: string;
  reference: string;
  date: string;
  amount: number;
  balance: number | null;
  due_date: string | null;
};
type WorkerRecord = {
  id: string;
  kind: string;
  reference: string;
  at: string;
  lines: unknown;
  href: string;
};
function workDescription(record: WorkerRecord) {
  if (!Array.isArray(record.lines)) return "";
  const lines = record.lines.filter(line => line && typeof line === "object");
  const received = record.kind === "receipt" ? lines.filter(line => line.kind !== "consumed") : lines;
  return (received.length ? received : lines)
    .slice(0, 3)
    .flatMap((line: unknown) => {
      if (!line || typeof line !== "object") return [];
      const row = line as Record<string, unknown>;
      const name =
        typeof row.name === "string"
          ? row.name
          : typeof row.description === "string"
            ? row.description
            : "";
      const quantity =
        typeof row.quantity === "number" && Number.isFinite(row.quantity)
          ? row.quantity
          : null;
      const unit = typeof row.unit === "string" ? row.unit : "";
      return (
        [quantity === null ? "" : `${quantity}${unit && unit !== "pcs" ? ` ${unit}` : ""}`, name]
          .filter(Boolean)
          .join(" ") || []
      );
    })
    .join(" + ");
}
type WorkerData = {
  jobs: Job[];
  directoryAvailable?: boolean;
  directoryWorkers?: { id: string; activeCount: number }[];
  legacy?: unknown[];
  total?: number;
  draftCount?: number;
  completedTotal?: number;
  nextCursor: string | null;
  permissions?: { recordPayment?: boolean };
  account: {
    advanceApplied?: number;
    approved?: number;
    nextAdvance?: WorkerAdvance | null;
    lastPaymentId?: string | null;
    pendingApproval?: number;
    recognised: number;
    paid: number;
    due: number;
    unknown: number;
  } | null;
};
export function ContactDetails({ id }: { id: string }) {
  const auth = useAuth(),
    params = useSearchParams(),
    boot = useWorkspaceBootstrap(),
    entity = params.get("entity") || boot.data?.activeEntityId || "";
  return (
    <ScopedContactDetails
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${id}`}
      id={id}
      entity={entity}
    />
  );
}
function ScopedContactDetails({ id, entity }: { id: string; entity: string }) {
  const auth = useAuth(),
    params = useSearchParams(),
    [party, setParty] = useState<ExternalParty | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState(false),
    [pane, setPane] = useState<
      "details" | "purchases" | "work" | "charges" | "tax"
    >(() =>
      ["purchases", "work", "charges", "tax"].includes(params.get("view") || "")
        ? (params.get("view") as "purchases" | "work" | "charges" | "tax")
        : "details",
    ),
    [account, setAccount] = useState<{
      summary: Record<string, number>;
      entries: AccountEntry[];
      next: number | null;
    } | null>(null),
    [accountError, setAccountError] = useState(""),
    [accountLoading, setAccountLoading] = useState(false),
    [offset, setOffset] = useState(0),
    [workers, setWorkers] = useState<WorkerData | null>(null),
    [paying, setPaying] = useState<Job | null>(null),
    [managingAdvances, setManagingAdvances] = useState(params.get("advance") === "1"),
    [accountActions, setAccountActions] = useState(false),
    [choosePayable, setChoosePayable] = useState(false),
    [paymentReceipt, setPaymentReceipt] = useState<PostedPayment | null>(null),
    [showReceipt, setShowReceipt] = useState(false),
    [workerOffset, setWorkerOffset] = useState(0),
    [workerError, setWorkerError] = useState(""),
    [workerLoading, setWorkerLoading] = useState(false),
    [historyRows, setHistoryRows] = useState<WorkerRecord[]>([]),
    [historyOffset, setHistoryOffset] = useState(0),
    [historyLoaded, setHistoryLoaded] = useState(false),
    [historyLoading, setHistoryLoading] = useState(false),
    [historyError, setHistoryError] = useState(""),
    [historyNext, setHistoryNext] = useState<number | null>(null);
  const supplier =
      party && ["supplier", "manufacturer"].includes(party.party_type),
    customer = party?.party_type === "customer",
    kind = supplier ? "suppliers" : customer ? "customers" : "karigars",
    back = safeMoreReturn(params.get("return"), `/more/${kind}`),
    canEdit = ["owner", "admin", "manager"].includes(auth.user?.role || "");
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/contacts?${new URLSearchParams({ entity, id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Contact unavailable.");
        if (!controller.signal.aborted) setParty(body);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, attempt]);
  const showPurchases = pane === "purchases";
  useEffect(() => {
    if (!entity || !supplier) return;
    const controller = new AbortController();
    setAccountLoading(true);
    setAccountError("");
    void fetch(
      `/api/workspace/party-account?${new URLSearchParams({ entity, party: id, kind: "supplier", offset: String(offset), ...(showPurchases ? {purchaseDetails:"1"} : {}) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Account unavailable.");
        if (!controller.signal.aborted)
          setAccount((old) =>
            offset && old
              ? {
                  ...body,
                  entries: [
                    ...old.entries,
                    ...body.entries.filter(
                      (row: AccountEntry) =>
                        !old.entries.some((prior) => prior.key === row.key),
                    ),
                  ],
                }
              : body,
          );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setAccountError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAccountLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, supplier, offset, attempt, showPurchases]);
  useEffect(() => {
    if (
      !entity ||
      !party ||
      supplier ||
      customer ||
      !["details", "charges"].includes(pane)
    )
      return;
    const controller = new AbortController();
    setWorkerLoading(true);
    setWorkerError("");
    async function readJobs(filter: string) {
      const query = new URLSearchParams({ entity, view:"workers", worker:id, filter, cursor:String(pane === "details" ? 0 : workerOffset) });
      const response = await fetch("/api/production/home?" + query, {cache:"no-store",signal:controller.signal});
      const body = await response.json();
      if (!response.ok) throw Error(body.error || "Worker records unavailable.");
      return body as WorkerData;
    }
    // The worker API returns active work and completed work in separate pages.
    // Both can contain approved but unpaid charges.
    void Promise.all(pane === "charges" ? [readJobs("Active"),readJobs("Completed")] : [readJobs("Completed")])
      .then(([body, completed]) => {
        if (completed) {
          body.jobs = [...new Map([...body.jobs,...completed.jobs].map(job=>[job.id,job])).values()];
          body.nextCursor = body.nextCursor ?? completed.nextCursor;
        }
        if (pane === "details" && body.directoryAvailable && Number.isSafeInteger(body.total))
          body.completedTotal = body.total;
        if (!controller.signal.aborted)
          setWorkers((old) =>
            pane === "charges" && workerOffset && old
              ? {
                  ...body,
                  jobs: [
                    ...old.jobs,
                    ...body.jobs.filter(
                      (row: Job) =>
                        !old.jobs.some((prior) => prior.id === row.id),
                    ),
                  ],
                }
              : body,
          );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setWorkerError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setWorkerLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, party, supplier, customer, pane, workerOffset, attempt]);
  useEffect(() => {
    if (
      !entity ||
      !party ||
      supplier ||
      customer ||
      !["details", "work"].includes(pane)
    )
      return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError("");
    setHistoryLoaded(false);
    void fetch(
      `/api/workspace/worker-records?${new URLSearchParams({ entity, worker: id, offset: String(historyOffset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Worker records unavailable.");
        if (!controller.signal.aborted) {
          setHistoryRows((old) =>
            historyOffset
              ? [
                  ...old,
                  ...body.rows.filter(
                    (row: WorkerRecord) =>
                      !old.some((prior) => prior.id === row.id),
                  ),
                ]
              : body.rows,
          );
          setHistoryNext(body.next ?? null);
          setHistoryLoaded(true);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setHistoryError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, party, supplier, customer, pane, historyOffset, attempt]);
  const paneLoading = pane === "work" ? historyLoading : workerLoading,
    paneError = pane === "work" ? historyError : workerError;
  const paneReturn = `/more/parties/${id}?${new URLSearchParams({ view: pane, return: back, ...(params.get("entity") ? {entity} : {}) })}`;
  function selectPane(
    value: "details" | "purchases" | "work" | "charges" | "tax",
  ) {
    if (value === "purchases" || pane === "purchases") setOffset(0);
    setPane(value);
    const url = new URL(window.location.href);
    if (value === "details") url.searchParams.delete("view");
    else url.searchParams.set("view", value);
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search,
    );
  }
  const fact = (label: string, value: string) => (
    <div className="more-fact">
      <span>{label}</span>
      <strong>{value || "Not set"}</strong>
    </div>
  );
  const firstPurchase = account?.entries.find(entry => entry.kind === "purchase");
  const onlyInvoice = account?.summary.invoices === 1 && account.next === null ? firstPurchase : undefined;
  const posted = params.get("posted") || workers?.account?.lastPaymentId;
  useEffect(() => {
    if (!posted || !entity || pane !== "charges" || !/^[0-9a-f-]{36}$/i.test(posted)) return;
    const abort = new AbortController();
    void fetch("/api/production/workspace?" + new URLSearchParams({entity, operation:posted}), {signal:abort.signal,cache:"no-store"})
      .then(async response => {
        if (!response.ok) return;
        const body = await response.json(), saved = body.result;
        if (!abort.signal.aborted && body.status === "committed" && saved?.job && validReceipt(saved,{id:saved.job.id,worker:id,entity},posted)) setPaymentReceipt(saved);
      }).catch(() => { /* The job history also retains the original payment. */ });
    return () => abort.abort();
  },[posted,entity,id,pane]);
  const worker = Boolean(party && !supplier && !customer);
  const workshop = party?.metadata?.workerType === "Workshop";
  const noWork = historyLoaded &&
    !historyLoading &&
    !historyError &&
    !workerLoading &&
    !workerError &&
    !historyRows.length &&
    historyNext === null &&
    workers?.jobs.length === 0 &&
    !workers.account?.nextAdvance &&
    !workers.legacy?.length &&
    !workers.draftCount &&
    !workers.directoryWorkers?.some(row => row.id === id && row.activeCount > 0) &&
    workers.nextCursor === null &&
    workers.account &&
    [
      workers.account.recognised,
      workers.account.paid,
      workers.account.due,
      workers.account.unknown,
    ].every((value) => value === 0);
  const createdWorker = worker && noWork && params.get("created") === "1";
  const closedCount = !workerLoading && !workerError ? workers?.completedTotal : undefined;
  const title =
    pane === "tax"
      ? "Tax details"
      : pane === "purchases"
        ? "Purchases"
        : pane === "work"
          ? "Work history"
          : pane === "charges"
            ? "Charges & payments"
            : supplier
              ? "Supplier details"
              : customer
                ? "Customer details"
                : "Job worker details";
  const payableJobs = workers?.jobs.filter(j => j.worker === id && j.entity === entity && j.status !== "draft" && (payable(j) ?? 0) > 0) || [];
  const allAccountJobs = workers?.jobs.filter(j => j.status !== "draft" && j.worker === id && j.entity === entity) || [];
  const completedWork = allAccountJobs
    .filter(job => job.status === "completed" && (approvedCharges(job) ?? 0) > 0)
    .sort((a, b) => (b.completedAt || b.createdAt).localeCompare(a.completedAt || a.createdAt))[0];
  const workHistoryAction = <DirectoryRecord name="Work history" detail="Original issues and receipts" onClick={() => selectPane("work")} />;
  const completeAmounts = workers?.account && workers.nextCursor === null && !workers.account.unknown &&
    allAccountJobs.every(j => approvedCharges(j) !== null) &&
    amount(allAccountJobs.reduce((sum,j) => sum + (charges(j) ?? 0),0)) === workers.account.recognised &&
    amount(allAccountJobs.reduce((sum,j) => sum + j.paid,0)) === workers.account.paid;
  const canRecord = ["owner","admin"].includes(auth.user?.role || "") && workers?.permissions?.recordPayment !== false;
  const advanceApplied = workers?.account?.advanceApplied ?? 0;
  if (pane === "charges" && managingAdvances && canRecord && workers?.account && party && auth.user) return <WorkerAdvances
    entity={entity} worker={id} name={party.name} user={auth.user.id} source={workers?.account?.nextAdvance} jobs={payableJobs}
    hasMore={Boolean(workers?.nextCursor)} loading={workerLoading} loadMore={()=>setWorkerOffset(Number(workers?.nextCursor))}
    done={()=>{
      const url = new URL(window.location.href);
      url.searchParams.delete("advance");
      window.history.replaceState(window.history.state, "", url.pathname + url.search);
      setManagingAdvances(false);setAccountActions(false);setWorkerOffset(0);setAttempt(n=>n+1);
    }}/>;
  const settled = Boolean(workers?.account && (workers.account.paid > 0 || advanceApplied > 0) && workers.account.due === 0);
  if (pane === "charges" && party && auth.user && paying) return <WorkerPayment job={paying} user={auth.user.id} name={party.name}
    code={recordedCode(party)} business={auth.user.businessName || ""}
    pendingApproval={workers?.account?.pendingApproval ?? (completeAmounts ? amount(allAccountJobs.reduce((sum,j)=>sum+(j.rate.due === "approval" ? Math.max(0,(charges(j) ?? 0)-j.rate.approved) : 0),0)) : null)} close={()=>{setPaying(null);setAttempt(n=>n+1);}}
    rememberOperation={operation=>{
      const url = new URL(window.location.href);
      url.searchParams.set("view","charges");
      url.searchParams.set("posted",operation);
      window.history.replaceState(window.history.state,"",url.pathname+url.search);
    }}
    recorded={receipt=>{
      setPaying(null);setChoosePayable(false);setPaymentReceipt(receipt);setWorkerOffset(0);setAttempt(n=>n+1);
    }}/>;
  if (pane === "charges" && party && auth.user && showReceipt && paymentReceipt) return <WorkerPaymentReceipt receipt={paymentReceipt}
    name={party.name} code={recordedCode(party)} business={auth.user.businessName || ""} done={()=>setShowReceipt(false)}/>;
  if (pane === "charges" && party && choosePayable) return <MoreSurface title="Choose approved work" context={party.name} onBack={()=>setChoosePayable(false)}>
    {payableJobs.map(j=><DirectoryRecord key={j.id} name={j.reference} detail={j.process} value={money(payable(j)!)} onClick={()=>setPaying(j)}/>)}
    {workers?.nextCursor && <Button disabled={workerLoading} onClick={()=>setWorkerOffset(Number(workers.nextCursor))}>Load more jobs</Button>}
    {workerError && <p role="alert">{workerError} <Button onClick={()=>setAttempt(n=>n+1)}>Retry</Button></p>}
    {!payableJobs.length && !workerLoading && <p>No approved amount due on the listed jobs.</p>}
  </MoreSurface>;
  return (
    <MoreSurface
      title={title}
      context={pane === "charges" && party ? [party.name, recordedCode(party)].filter(Boolean).join(" · ") : undefined}
      className={pane === "charges" ? "more-worker-account" : pane === "work" ? "more-worker-history" : undefined}
      footer={pane === "charges" && workers?.account && !paneError && !paneLoading && !settled && canRecord ?
        payableJobs.length || workers.nextCursor ? <Button variant="primary" onClick={() => {
          if (payableJobs.length === 1 && !workers.nextCursor) setPaying(payableJobs[0]); else setChoosePayable(true);
        }}>Record payment</Button> : <ActionLink variant="primary" href={`/production?worker=${id}`}>Record payment</ActionLink> : undefined}
      back={back}
      onBack={pane !== "details" ? () => selectPane("details") : undefined}
      node={
        pane === "charges" ? settled ? "2967:38779" : "2967:38602" : pane === "tax"
          ? contactGstStatus(party?.metadata) === "Registered" ? "2965:35031" : "2658:6879"
          : pane === "work"
            ? "2645:6413"
            : supplier
              ? "2658:6846"
              : worker && pane === "details" ? (createdWorker ? "2965:34882" : noWork ? (workshop ? "2965:35569" : "2965:35558") : "2965:34809") : "2645:6400"
      }
      action={
        party && canEdit && pane === "details" ? (
          <Button onClick={() => setEditing(true)}>Edit</Button>
        ) : null
      }
    >
      {loading ? <p role="status">Loading contact…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry contact
          </Button>
        </p>
      ) : null}
      {party && !error ? (
        <>
          {pane !== "charges" && <div
            className={
              supplier
                ? "more-identity more-supplier-identity"
                : worker && (pane === "details" || pane === "work") ? "more-identity more-worker-identity" : "more-identity"
            }
          >
            <span className="wf-initials">{worker && !/\s/.test(party.name.trim()) ? party.name.slice(0,2).toUpperCase() : initials(party.name)}</span>
            <span>
              <h2>{party.name}</h2>
              <small>
                {recordedCode(party) ||
                  String(
                    party.metadata?.workerType ||
                      party.party_type.replaceAll("_", " "),
                  )}
              </small>
            </span>
          </div>}
          {pane === "tax" ? (
            <>
              {fact(
                "State",
                gstStates[String(party.metadata?.stateCode || "")] ||
                  party.location ||
                  "",
              )}
              {contactGstStatus(party.metadata) === "Registered" ? <>
                {party.gstin ? <details className="more-tax-registration-number"><summary className="more-fact"><span>GSTIN</span><strong>On file</strong></summary><p>{party.gstin}</p></details> : fact("GSTIN","Not recorded")}
                {fact("Verification","Not verified")}
              </> : fact("GST status", contactGstStatus(party.metadata))}

            </>
          ) : null}
          {pane === "details" ? (
            <>
              {supplier
                ? party.phone
                  ? fact(
                      "Phone",
                      "•••• " + party.phone.replace(/\D/g, "").slice(-4),
                    )
                  : null
                : worker && party.phone ? <div className="more-fact"><span>Phone</span><a href={"tel:" + party.phone.replace(/[^+\d]/g,"")} aria-label={"Call " + party.name}>{workshop && !createdWorker ? "On file" : "•••• " + party.phone.replace(/\D/g,"").slice(-4)}</a></div> : fact("Phone", party.phone || "")}
              {!supplier && !customer
                ? fact("Type", String(party.metadata?.workerType || ""))
                : null}
              {supplier
                ? fact(
                    "State",
                    gstStates[String(party.metadata?.stateCode || "")] ||
                      party.location ||
                      "",
                  )
                : fact(
                    worker && !createdWorker && Array.isArray(party.metadata?.workTypes) && party.metadata.workTypes.length === 1 ? "Work type" : "Work types",
                    Array.isArray(party.metadata?.workTypes)
                      ? party.metadata.workTypes.join(", ")
                      : "",
                  )}
              {party.notes ? fact("Contact note", party.notes) : null}
              <div>
                {supplier ? (
                  account?.summary.invoices === 0 &&
                  !accountLoading &&
                  !accountError &&
                  !account.entries.length &&
                  account.next === null &&
                  [
                    "balanceDue",
                    "purchases",
                    "payments",
                    "creditsApplied",
                    "supplierCredit",
                  ].every((key) => account.summary[key] === 0) ? (
                    <>
                      {fact(
                        "GST registration",
                        contactGstStatus(party.metadata),
                      )}
                      {contactGstStatus(party.metadata) === "Registered" ? (
                        <button className="more-fact more-gstin-status" aria-label="Tax details" onClick={() => selectPane("tax")}>
                          <span>GSTIN</span>
                          <strong>{party.gstin ? "On file · Not verified" : "Not recorded"}</strong>
                        </button>
                      ) : null}
                      <p className="more-caption">No purchases recorded</p>
                    </>
                  ) : (
                    <div className="more-supplier-links">
                      <DirectoryRecord name="Purchases"
                        detail={firstPurchase ? firstPurchase.reference + " · " + money(firstPurchase.amount) : "Original posted purchases"}
                        onClick={() => selectPane("purchases")} />
                      <DirectoryRecord name="Supplier account" href={`/more/parties/${id}/account`}
                        detail={accountError ? "Account restricted or unavailable" : accountLoading ? "Checking balance…" : account
                          ? `${money(account.summary.balanceDue)} due${onlyInvoice?.due_date && account.summary.balanceDue > 0 ? " · " + formatAccountingDate(onlyInvoice.due_date) : ""}`
                          : "Balance not confirmed"} />
                      <SupplierDeliveries entity={entity} party={id} />
                      <SlotLines slot="supplier" look="sales" params={{ entity, party: id }} />
                      <DirectoryRecord name="Tax details"
                        detail={contactGstStatus(party.metadata) === "Registered" ? "Not verified" : contactGstStatus(party.metadata)}
                        onClick={() => selectPane("tax")} />
                    </div>
                  )
                ) : customer ? (
                  <Link
                    className="more-menu-row"
                    href={`/more/customers/${id}`}
                  >
                    <strong>Open customer record</strong>
                    <span aria-hidden="true">›</span>
                  </Link>
                ) : noWork ? (
                  !createdWorker && <p className="more-worker-status">No work assigned</p>
                ) : (
                  <>
                    <button
                      className="more-menu-row"
                      onClick={() => selectPane("work")}
                    >
                      <span>
                        <strong>Work history</strong>
                        <small>{closedCount ? closedCount + (closedCount === 1 ? " completed job" : " completed jobs") : "Linked issues and receipts"}</small>
                      </span>
                      <span aria-hidden="true">›</span>
                    </button>
                    <WorkerPieces entity={entity} worker={id} name={party.name} back={paneReturn} />
                    <button
                      className="more-menu-row"
                      onClick={() => selectPane("charges")}
                    >
                      <span>
                        <strong>Charges & payments</strong>

                      </span>
                      <span aria-hidden="true">›</span>
                    </button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              {pane === "purchases" ? (
                <>
                  {accountLoading ? (
                    <p role="status">Loading purchases…</p>
                  ) : null}
                  {accountError ? (
                    <p role="alert">
                      {accountError}
                      <Button onClick={() => setAttempt((n) => n + 1)}>
                        Retry purchases
                      </Button>
                    </p>
                  ) : null}
                  {!accountError
                    ? account?.entries
                        .filter((entry) => entry.kind === "purchase")
                        .map((entry) => (
                          <DirectoryRecord key={entry.key}
                            name={(entry.purchaseSummary?.reference || entry.reference) + " · " + money(entry.amount)}
                            detail={[
                              entry.purchaseSummary?.reference && entry.reference !== entry.purchaseSummary.reference ? entry.reference : "",
                              purchaseQuantityText(entry.purchaseSummary?.quantities || []),
                              formatAccountingDate(entry.date),
                            ].filter(Boolean).join(" · ")}
                            href={`/r/${entry.invoice_id}?return=${encodeURIComponent(paneReturn)}`}
                          />
                        ))
                    : null}
                  {account?.next !== null && account?.next !== undefined ? (
                    <Button
                      disabled={accountLoading}
                      onClick={() => setOffset(account.next!)}
                    >
                      Load earlier purchases
                    </Button>
                  ) : !accountLoading &&
                    !accountError &&
                    !account?.entries.some((row) => row.kind === "purchase") ? (
                    <p>No recorded purchases.</p>
                  ) : null}
                </>
              ) : (
                <>
                  {paneLoading ? (
                    <p role="status">Loading linked work…</p>
                  ) : null}
                  {paneError ? (
                    <p role="alert">
                      {paneError}
                      <Button onClick={() => setAttempt((n) => n + 1)}>
                        Retry worker records
                      </Button>
                    </p>
                  ) : null}
                  {pane === "charges" && workers?.account && !paneError ? (
                    <>
                      <div className="more-worker-balance"><h2>Approved balance</h2><strong>{money(workers.account.due)}</strong></div>
                      {workers.account.approved !== undefined && !workers.account.unknown ? fact("Approved charges", money(workers.account.approved)) : completeAmounts
                        ? fact("Approved charges", money(amount(allAccountJobs.reduce((sum,j) => sum + (approvedCharges(j) ?? 0),0))))
                        : fact("Recognised charges", money(workers.account.recognised))}
                      {advanceApplied > 0 && fact("Advance applied", "−" + money(advanceApplied))}
                      {(workers.account.paid > 0 || !advanceApplied) && fact("Payments recorded", (workers.account.paid > 0 ? "−" : "") + money(workers.account.paid))}
                      {workers.jobs.filter(job => job.status !== "draft" && job.rate.due === "approval").map(job => {
                        const recognised = charges(job);
                        const pending = recognised === null ? 0 : recognised - job.rate.approved;
                        return pending > 0 ? <DirectoryRecord key={job.id} name="Pending approval"
                          detail={job.reference + (settled ? " · not in the balance" : " · not in the amount due")} value={money(pending)}
                          href={`/production?job=${job.id}`} /> : null;
                      })}
                      {workers.account.unknown ? (
                        <p>
                          {workers.account.unknown} jobs have charges not yet
                          confirmed.
                        </p>
                      ) : null}
                      <h2 className="more-section-label"><button className="worker-account-activity" aria-expanded={accountActions} aria-controls="worker-account-records" onClick={()=>setAccountActions(value=>!value)}>Activity</button></h2>
                      {paymentReceipt && <DirectoryRecord name="Recorded payment" detail={paymentReceipt.event.payload.method + " · against approved work"}
                        value={money(Number(paymentReceipt.event.payload.amount))} onClick={()=>setShowReceipt(true)}/>}
                      {!paymentReceipt && (completedWork ?
                        <DirectoryRecord name="Completed work" detail={[completedWork.reference, completedWork.process].filter(Boolean).join(" · ")}
                          href={`/production?job=${completedWork.id}&return=${encodeURIComponent(paneReturn)}`}/>
                        : workHistoryAction)}
                    </>
                  ) : null}
                  {pane === "work" && !paneError
                    ? [...historyRows].sort((a,b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).map((row) => (
                        <Link
                          className="more-record-row"
                          key={row.id}
                          href={`${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(paneReturn)}`}
                        >
                          <span>
                            <strong>
                              {shortRefs(row.kind === "receipt" ? jobReceiptReference(row.id) : row.reference)} ·{" "}
                              {row.kind === "issue" ? "Issue" : "Receipt"}
                            </strong>
                            <small>{workDescription(row)} · <time dateTime={row.at}>{new Date(row.at).toLocaleDateString("en-IN",{day:"numeric",month:"short"})}</time></small>
                          </span>
                          <span aria-hidden="true">›</span>
                        </Link>
                      ))
                    : null}
                  {pane === "work" && historyNext !== null ? (
                    <Button
                      disabled={paneLoading}
                      onClick={() => setHistoryOffset(historyNext)}
                    >
                      Load earlier work
                    </Button>
                  ) : pane === "work" &&
                    historyLoaded &&
                    !paneLoading &&
                    !paneError &&
                    !historyRows.length ? (
                    <p>No issues or receipts linked to this worker.</p>
                  ) : null}
                  {pane === "charges" && !paneError && accountActions ? <section id="worker-account-records" aria-label="Original jobs and advances">
                    {canRecord && workers?.account?.advanceApplied !== undefined && <DirectoryRecord name="Worker advances" detail="Record a paid advance or apply available credit" onClick={()=>setManagingAdvances(true)}/>}

                    {(paymentReceipt || completedWork) && workHistoryAction}
                    {workers?.jobs
                        .filter((job) => job.status !== "draft")
                        .map((job) => (
                          <Link
                            className="more-record-row"
                            key={job.id}
                            href={`/production?job=${job.id}`}
                          >
                            <span>
                              <strong>
                                {shortRefs(job.reference)} · {job.process}
                              </strong>
                              <small>
                                {job.status} · {businessDateOf(job.createdAt)}
                              </small>
                            </span>
                            <span aria-hidden="true">›</span>
                          </Link>
                        ))}</section> : null}
                  {pane === "charges" && workers?.nextCursor ? (
                    <Button
                      disabled={paneLoading}
                      onClick={() =>
                        setWorkerOffset(Number(workers.nextCursor))
                      }
                    >
                      Load earlier jobs
                    </Button>
                  ) : null}
                </>
              )}
            </>
          )}
          {editing ? (
            <ContactEditor
              party={party}
              kind={kind}
              onClose={() => {
                setEditing(false);
                setAttempt((n) => n + 1);
              }}
            />
          ) : null}
        </>
      ) : null}
    </MoreSurface>
  );
}
