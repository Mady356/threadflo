"use client";
import {accountingToday} from "@/lib/threadflo/accounting-date";
import {TallyFinancialStatus} from "./TallyFinancialStatus";
import { useEffect, useState, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { newVoucher } from "@/lib/threadflo/data";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { visitLabel } from "@/lib/threadflo/sales-visit";
import { Screen, SearchInput, Row, Photo, Button, Empty, TaskHeader, money } from "../ui";
import "./sales.css";
import "../workflows.css";
import { ReturnSettlement } from "./ReturnSettlement";
import {selectedReturnValue,savedReturnEventValue,returnFinancialAllocation} from '@/lib/threadflo/sales-return-value';
import { validSalesReturnDocument } from "@/lib/threadflo/sales-return-documents";
import { salesAccountReturn } from "@/lib/threadflo/sales-account-navigation";
import {MinimalReturnForm} from './MinimalReturnForm';
import {SalesExchange} from './SalesExchange';
import {useWorkspaceBootstrap} from '@/lib/workspace-bootstrap';
export function SalesReturns() {
  const auth = useAuth(), store = useOSStore(), query = useSearchParams();
  if (query.get("mode") === "exchange") return <SalesExchange />;
  return <ScopedSalesReturns key={`${auth.user?.id}:${auth.user?.businessId}:${store.activeEntityId}:${query.get("visit") || "list"}`} />;
}
function ScopedSalesReturns() {
  const workspace=useWorkspaceBootstrap();
  const router = useRouter(),
    replacementId = useRef(crypto.randomUUID());
  const [receiving, setReceiving] = useState(""),
    [range, setRange] = useState("Last 30 days");
  const s = useOSStore(),
    auth = useAuth(),
    query = useSearchParams(),
    [search, setSearch] = useState(""),
    [rows, setRows] = useState<VisitRecord[]>([]),
    [record, setRecord] = useState<VisitRecord | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<
      Record<
        string,
        {
          quantity: number;
          condition: string;
          disposition?: string;
          checked?: boolean;
        }
      >
    >({}),
    [outcome, setOutcome] = useState(query.get('mode')==='exchange'?'Exchange':'Refund'),
    [reason, setReason] = useState(""),
    [accountingDate,setAccountingDate]=useState(accountingToday()),
    [refundMethod, setRefundMethod] = useState("Cash"),
    [done, setDone] = useState(false),
    [completedAmount,setCompletedAmount]=useState<number|null>(null),
    [attempt, setAttempt] = useState(0);
  const op = useRef<Record<string, unknown> | null>(null),
    legacyStorageKey = `threadflo:sales:return:${auth.user?.businessId}:${auth.user?.id}`,
    storageKey = `${legacyStorageKey}:${query.get("visit") || record?.id || "list"}`;
  const [uncertain, setUncertain] = useState(false),
    [loading, setLoading] = useState(true);
  const [replacement, setReplacement] = useState<SalesVisit | null>(null);
  const [review, setReview] = useState(false);
  const [actualRefund,setActualRefund]=useState(false),[refundReference,setRefundReference]=useState(''),[refundSent,setRefundSent]=useState(false);
  const [deferred, setDeferred] = useState(true), [rejected, setRejected] = useState(false), [recoveryBlocked, setRecoveryBlocked] = useState(false);
  const sending = useRef(false);
  const accountReturn = record && salesAccountReturn(query.get("accountReturn"), String(record.customer_id || ""), String(record.document.document.h.company_entity_id), record.id);
  const mixedAccountReturn = Boolean(accountReturn && record?.document.document.lines.some(line => line.serviceOnly) && record.document.document.lines.some(line => !line.serviceOnly));
  const canReturn = ["owner", "admin", "manager"].includes(auth.user?.role || "");
  useEffect(() => {
    const id = query.get("replacement");
    if (!id || !auth.user) return;
    let live = true;
    void fetch(`/api/sales/visits?id=${id}`)
      .then(async (response) => {
        const remote = await response.json();
        const cached = JSON.parse(
          localStorage.getItem(
            `threadflo:sales:v3:${auth.user!.businessId}:${auth.user!.id}:${s.activeEntityId}:${id}`,
          ) || "null",
        );
        const v: SalesVisit | null = response.ok
          ? remote.document
          : response.status === 404
            ? cached
            : null;
        if (!live || !v?.exchange || v.exchange.sourceId !== query.get("visit"))
          return;
        replacementId.current = v.id;
        setReplacement(v);
        setOutcome("Exchange");
        setSelected(Object.fromEntries(v.exchange.lines.map((l) => [l.id, l])));
        setReceiving(v.exchange.location);
      })
      .catch(() => {
        if (live)
          setError(
            "Could not restore replacement draft. Open it from unfinished visits.",
          );
      });
    return () => {
      live = false;
    };
  }, [query, auth.user, s.activeEntityId]);
  useEffect(() => {
    if (!auth.user) return;
    try {
      let saved = JSON.parse(localStorage.getItem(storageKey) || "null");
      // Upgrade the previous one-operation cache without dropping an uncertain
      // return when another invoice is opened. Persist the source-scoped copy
      // before removing the old key.
      const legacy = JSON.parse(localStorage.getItem(legacyStorageKey) || "null");
      if (legacy?.id) {
        const target = `${legacyStorageKey}:${legacy.id}`;
        const existing = localStorage.getItem(target);
        if (existing && JSON.stringify(JSON.parse(existing)) !== JSON.stringify(legacy)) throw Error("Conflicting retained return requests need reconciliation.");
        if (!existing) localStorage.setItem(target, JSON.stringify(legacy));
        localStorage.removeItem(legacyStorageKey);
        if (!saved && (!query.get("visit") || query.get("visit") === legacy.id)) saved = legacy;
      }
      if (saved) {
        op.current = saved;
        setUncertain(true);
        setOutcome(saved.payload.outcome);
        setReason(saved.payload.reason || "");
        setAccountingDate(saved.payload.accountingDate||accountingToday());
        setRefundMethod(saved.payload.refundMethod || "Cash");
        setActualRefund(Boolean(saved.payload.actualRefund));setRefundReference(saved.payload.actualRefund?.reference||'');setRefundSent(Boolean(saved.payload.actualRefund?.sent));
        setDeferred(saved.payload.refundPayableVersion === 1);
        setSelected(
          Object.fromEntries(
            saved.payload.lines.map(
              (l: { id: string; quantity: number; condition: string }) => [
                l.id,
                l,
              ],
            ),
          ),
        );
        void open(saved.id);
      }
    } catch {
      setRecoveryBlocked(true);
      setUncertain(true);
      setError(
        "Could not recover the previous return. Check the original sale before continuing.",
      );
    }
  }, [storageKey, legacyStorageKey, auth.user, query]);
  function clearOperation() {
    op.current = null;
    setUncertain(false);
    localStorage.removeItem(storageKey);
  }
  function completedDestination(source: VisitRecord, event: string) {
    const issued = source.returnDocuments?.find(d => d.event_id === event && validSalesReturnDocument(d, source.id));
    if (issued) {
      const paper = "/sales/return-documents/" + source.id + "/" + event;
      if (mixedAccountReturn && accountReturn && outcome === "Refund") return paper + "?" + new URLSearchParams({accountReturn});
      const soldPieces = issued.snapshot.lines.every(line => source.document.document.lines.some(original =>
        original.id === line.lineId && original.pieceSerialized && original.stockId && original.stockBarcode));
      if (soldPieces && ["Refund", "Store credit"].includes(issued.outcome)) return paper;
    }
    return "/sales?visit=" + source.id + "&context=return";
  }
  async function reconcile() {
    if (!op.current) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/sales/visits?id=${op.current.id}`),
        b = await r.json();
      if (!r.ok) throw Error(b.error);
      setRecord(b);
      if (b.events?.some((e: { id: string }) => e.id === op.current?.eventId)) {
        const destination = completedDestination(b, String(op.current?.eventId));
        setCompletedAmount(savedReturnEventValue(b,String(op.current?.eventId)));
        setDone(true);
        clearOperation();
        setError("");
        if (["Refund", "Store credit"].includes(outcome)) router.replace(destination);
      } else
        setError(
          "No completed return found. Retry safely uses the same operation ID.",
        );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check return");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    // A linked invoice is independently authorised by the Sales API. Do not
    // hold its return screen behind the unrelated full operational snapshot.
    if (!auth.user || (!query.get("visit") && !s.operationalHydrated)) return;
    let live = true;
    void fetch(
      `/api/sales/visits${query.get("visit") ? `?id=${query.get("visit")}` : `?entity=${s.activeEntityId}`}`,
    )
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error);
        if (live) {
          if (b.visits)
            setRows(
              b.visits.filter((v: VisitRecord) => v.status === "confirmed"),
            );
          else setRecord(b);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [s.operationalHydrated, s.activeEntityId, query, attempt, auth.user]);
  async function open(id: string) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/sales/visits?id=${id}`),
        b = await r.json();
      if (!r.ok) throw Error(b.error);
      setRecord(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load sale");
    } finally {
      setBusy(false);
    }
  }
  const lines = Object.entries(selected).filter(([, v]) => v.quantity > 0),
    allocation=returnFinancialAllocation(record,lines),
    projection=done&&completedAmount!==null?{amount:completedAmount,issue:''}:allocation,amount=projection.amount;
  async function confirm() {
    if (!record || busy || sending.current || recoveryBlocked||(!op.current&&projection.issue)) return;
    sending.current = true;
    const hadPendingRequest = Boolean(op.current);
    setBusy(true);
    setError("");
    if (!op.current)
      op.current = {
        id: record.id,
        revision: record.revision,
        eventId: crypto.randomUUID(),
        action: "return",
        payload: {
          location: receiving || record.document.document.h.godown,
          outcome:amount===0?'Refund':outcome,
          reason,
          ...(["owner","admin"].includes(auth.user?.role||"")?{accountingDate}:{}),
          refundMethod,
          ...(allocation.review?{returnAllocation:allocation.review}:{}),
          ...(outcome === "Refund"||amount===0 ? { refundPayableVersion: 1 } : {}),
          ...(outcome==='Refund'&&actualRefund&&allocation.excess>0?{actualRefund:{reference:refundReference,sent:refundSent}}:{}),
          lines: lines.map(([id, l]) => ({ id, ...l })),
        },
      };
    try {
      try { localStorage.setItem(storageKey, JSON.stringify(op.current)); }
      catch { if (!hadPendingRequest) op.current = null; throw Error("Could not retain the return request on this device. No new request was sent."); }
      setUncertain(true);
      const r = await fetch("/api/sales/visits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(op.current),
        }),
        b = await r.json();
      if (!r.ok) {
        setRejected(b.code === "return_not_committed");
        if (r.status < 500 && !hadPendingRequest) clearOperation();
        throw Error(b.error);
      }
      if (b.id !== op.current?.id || !b.events?.some((event: {id:string}) => event.id === op.current?.eventId)) throw Error("The return acknowledgement could not be verified.");
      const destination = completedDestination(b, String(op.current.eventId));
      setCompletedAmount(savedReturnEventValue(b,String(op.current.eventId)));
      setRecord(b);
      setDone(true);
      setReview(false);
      clearOperation();
      s.retryOperationalLoad();
      if (["Refund", "Store credit"].includes(outcome)) router.replace(destination);
    } catch (e) {
      setReview(false);
      setError(
        (e instanceof Error ? e.message : "Could not return") +
          (op.current
            ? " · Result uncertain; retry uses the same operation identity."
            : ""),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function chooseReplacement() {
    if (!record || !auth.user) return;
    if(projection.issue||amount<=0){setError(projection.issue||'These units have no remaining exchange value. Record their physical return without creating new credit.');return;}
    try {
      const document = newVoucher(s, "si");
      document.id = replacementId.current;
      document.h = {
        ...document.h,
        company_entity_id: record.document.document.h.company_entity_id,
        godown: record.document.document.h.godown,
        party: record.document.document.h.party,
        customer_name: record.document.document.h.customer_name,
        mobile: record.document.document.h.mobile,
        tax_inclusive: true,
      };
      document.lines = [];
      let v: SalesVisit = {
        ...structuredClone(record.document),
        id: document.id,
        revision: 0,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        document,
        view: "items",
        scroll: 0,
        payments: [],
        reactions: {},
        requests: [],
        context: { occasion: "", buyingFor: "", age: "", budget: "" },
        exchange: {
          sourceId: record.id,
          sourceRevision: record.revision,
          location: receiving || String(record.document.document.h.godown),
          value: amount,
          lines: lines.map(([id, l]) => ({
            id,
            ...l,
            disposition: l.disposition || "Hold for check",
          })),
        },
      };
      if (replacement)
        v = {
          ...replacement,
          updatedAt: new Date().toISOString(),
          view: replacement.document.lines.length ? "bill" : "items",
          exchange: v.exchange,
        };
      localStorage.setItem(
        `threadflo:sales:v3:${auth.user.businessId}:${auth.user.id}:${document.h.company_entity_id}:${v.id}`,
        JSON.stringify(v),
      );
      router.push(`/sales/record-sale?visit=${v.id}`);
    } catch {
      setError(
        "Could not retain the return draft on this device. Nothing has been recorded.",
      );
    }
  }
  if (query.get("visit") && !record) return <section className="tf-minimal-return"><TaskHeader title="Return goods" back={`/sales?visit=${query.get("visit")}&context=return`} /><div className="tf-minimal-return-scroll">{loading ? <p role="status">Loading original invoice…</p> : <><p className="tf-minimal-return-notice" role="alert">{error || "The original invoice is unavailable. No return was submitted."}</p><Button disabled={busy} onClick={() => { setLoading(true); setError(""); setAttempt(value => value + 1); }}>Reload original invoice</Button></>}</div></section>;
  if(record&&!done)return <MinimalReturnForm reason={reason} setReason={setReason} accountReturn={mixedAccountReturn ? accountReturn : null} record={record} selected={selected} setSelected={setSelected} locations={(workspace.data?.locations||s.locations).filter(l=>l.company_entity_id===record.document.document.h.company_entity_id).map(l=>({id:l.id,name:l.name}))} location={receiving||String(record.document.document.h.godown)} setLocation={setReceiving} amount={amount} outcome={outcome} setOutcome={setOutcome} method={refundMethod} setMethod={setRefundMethod} actualRefund={actualRefund} setActualRefund={setActualRefund} refundReference={refundReference} setRefundReference={setRefundReference} refundSent={refundSent} setRefundSent={setRefundSent} busy={busy} locked={uncertain||Boolean(op.current)||recoveryBlocked} recoveryBlocked={recoveryBlocked} canReturn={canReturn} error={error} valueIssue={projection.issue} recover={reconcile} retry={()=>void confirm()} review={review} setReview={setReview} confirm={()=>{if(outcome==='Exchange')chooseReplacement();else void confirm();}}/>;
  return (
    <div className="sv-return">
      <Screen title="Return" back="/sales" detail>
        {record&&["owner","admin"].includes(auth.user?.role||"")?<TallyFinancialStatus visitId={record.id} revision={record.revision}/>:null}
        {error && (
          <div className="sv-notice" role="alert">
            {error}
            <Button onClick={() => setAttempt((a) => a + 1)}>
              Reload records
            </Button>
          </div>
        )}
        {uncertain && (
          <div className="sv-notice">
            <p>
              A saved return operation needs checking before any new return.
            </p>
            <Button disabled={busy || !op.current} onClick={reconcile}>
              Check saved return
            </Button>
            <Button disabled={busy || recoveryBlocked} onClick={confirm}>
              Retry same return
            </Button>
            {rejected ? <Button disabled={busy} onClick={() => { clearOperation(); setRejected(false); setDeferred(true); setSelected({}); setOutcome(""); if (record) void open(record.id); }}>Reload current invoice and review again</Button> : null}
          </div>
        )}
        {!record ? (
          <>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Customer, mobile or bill number"
            />
            <div className="sv-filters">
              {["Last 30 days", "Any time"].map((value) => (
                <button
                  key={value}
                  aria-pressed={range === value}
                  onClick={() => setRange(value)}
                >
                  {value}
                </button>
              ))}
            </div>
            {rows
              .filter(
                (r) =>
                  range === "Any time" ||
                  Date.parse(r.created_at) >= Date.now() - 30 * 86400000,
              )
              .filter((r) =>
                `${visitLabel(r.document)} ${r.document.document.h.mobile} SAL-${r.id.slice(0, 8)} ${r.sale_id}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((r) => (
                <Row
                  key={r.id}
                  title={visitLabel(r.document)}
                  meta={`${r.invoice_number || "SAL-" + r.id.slice(0, 8)} · ${money(r.total)}`}
                  onClick={() => void open(r.id)}
                />
              ))}
            {loading && <p role="status">Loading original sales…</p>}
            {!loading && !rows.length && (
              <Empty title="Find the original sale">
                <p>
                  Only authorised saved sales appear here. No sample customer
                  has been selected.
                </p>
              </Empty>
            )}
            <p className="tf-cap">
              Older records remain available through Sales search.
              Manual/pre-Threadflo returns need an established policy; this
              screen does not invent one.
            </p>
          </>
        ) : (
          <>
            <h2>{visitLabel(record.document)}</h2>
            {!canReturn ? <p role="status">A manager must authorise a return. This invoice remains available to review.</p> : null}
            <p>
              Original sale {money(record.total)} · recorded / applied{" "}
              {money(record.paid)}
            </p>
            {done ? (
              <>
                <h2>Return recorded</h2>
                <p>
                  {amount===0?'Physical return':outcome}. Stock condition and the financial resolution are saved. The original invoice is unchanged.
                </p>
                {outcome === "Exchange" && (
                  <Link
                    className="tf-button tf-primary"
                    href={`/sales/record-sale?exchange=${record.id}`}
                  >
                    Choose replacement items
                  </Link>
                )}
                {amount>0&&outcome === "Store credit" && (
                  <p>
                    Return credit retained against this customer. No cash refund
                    was recorded.
                  </p>
                )}
                {amount===0?<p>Physical return recorded. No payment or new refund payable was created; earlier corrections remain on the original account.</p>:outcome === "Refund" ? actualRefund?<><p>Staff recorded this refund as actually sent by {refundMethod}. The saved return and payment remain linked.</p><Link className="tf-button tf-primary" href={`/sales/refunds?visit=${record.id}`}>View saved refund details</Link></>:deferred ? <><p>Refund payable recorded. No payment has been recorded by this return.</p><Link className="tf-button tf-primary" href={`/sales/refunds?visit=${record.id}`}>Refund details · record payment when sent</Link></> : <p>This refund was recorded under the earlier payment workflow. Its original receipt is retained on the invoice; it has not been relabelled unpaid.</p> : null}
                <Link
                  className="tf-button"
                  href={`/sales/record-sale?visit=${record.id}`}
                >
                  Back to sale
                </Link>
              </>
            ) : (
              <>
                {record.lines?.map((l) => (
                  <div key={l.id} className="sv-return-line">
                    <div className="sv-line-heading">
                      <Photo src={l.snapshot.photo} />
                      <strong>{l.snapshot.name}</strong>
                      <b>{money(l.total)}</b>
                    </div>
                    <p>
                      Sold {l.quantity} · handed over {l.handed} · returned{" "}
                      {l.returned}
                    </p>
                    <label>
                      Return quantity
                      <input
                        type="number"
                        min="0"
                        max={Math.min(
                          l.quantity - l.returned,
                          l.handed - l.returned,
                        )}
                        value={selected[l.id]?.quantity || 0}
                        disabled={busy || Boolean(op.current)}
                        onChange={(e) =>
                          setSelected((c) => ({
                            ...c,
                            [l.id]: {
                              quantity: Number(e.target.value),
                              condition: c[l.id]?.condition || "",
                              disposition:
                                c[l.id]?.disposition || "Hold for check",
                              checked: c[l.id]?.checked || false,
                            },
                          }))
                        }
                      />
                    </label>
                    {selected[l.id]?.quantity > 0 && (
                      <label>
                        Condition
                        <select
                          disabled={busy || Boolean(op.current)}
                          value={selected[l.id]?.condition || ""}
                          onChange={(e) =>
                            setSelected((c) => ({
                              ...c,
                              [l.id]: { ...c[l.id], condition: e.target.value,
                                ...((auth.user?.role!=='owner' && ['Worn','Damaged','Repair'].includes(e.target.value)) ? {disposition:'Hold for check',checked:false} : {}),
                              },
                            }))
                          }
                        >
                          <option value="">Choose condition</option>
                          <option>Unworn, tags on</option>
                          <option>Worn</option>
                          <option>Damaged</option>
                        </select>
                      </label>
                    )}
                    {selected[l.id]?.quantity > 0 ? (
                      <>
                        <label>
                          After receiving
                          <select
                            value={
                              selected[l.id].disposition || "Hold for check"
                            }
                            disabled={busy || Boolean(op.current)}
                            onChange={(e) =>
                              setSelected((c) => ({
                                ...c,
                                [l.id]: {
                                  ...c[l.id],
                                  disposition: e.target.value,
                                  checked: false,
                                },
                              }))
                            }
                          >
                            <option>Hold for check</option>
                            <option disabled={auth.user?.role!=='owner' && ['Worn','Damaged','Repair'].includes(selected[l.id].condition)}>Back to sale</option>
                          </select>
                        </label>
                        {['Worn','Damaged','Repair'].includes(selected[l.id].condition) ? <p className="tf-cap">Owner approval is required before this item becomes available stock. Staff can receive it on hold.</p> : null}
                        {selected[l.id].disposition === "Back to sale" ? (
                          <label>
                            <input
                              type="checkbox"
                              checked={!!selected[l.id].checked}
                              onChange={(e) =>
                                setSelected((c) => ({
                                  ...c,
                                  [l.id]: {
                                    ...c[l.id],
                                    checked: e.target.checked,
                                  },
                                }))
                              }
                            />
                            Authorised condition check completed
                          </label>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ))}
                <label>
                  Financial resolution
                  <select
                    value={outcome}
                    disabled={busy || Boolean(op.current)}
                    onChange={(e) => setOutcome(e.target.value)}
                  >
                    <option value="">Choose resolution</option>
                    <option>Refund</option>
                    <option disabled={!record.customer_id}>Store credit</option>
                    <option>Exchange</option>
                    <option>Balance adjustment</option>
                  </select>
                </label>
                {outcome === "Store credit" ? (
                  <p className="sv-notice">
                    Customer-linked spendable credit is retained after this physical return. It is not a cash refund. The original invoice and accounting credit remain linked.
                  </p>
                ) : null}
                {outcome === "Refund" && (
                  <>
                    <p className="sv-notice">
                      Record the return now. This creates a refund payable, not a paid refund. Payment can be recorded separately after staff send it.
                    </p>
                    <label>
                      Refund method
                      <select
                        disabled={busy || uncertain}
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value)}
                      >
                        <option>Cash</option>
                        <option>UPI</option>
                        <option>Card</option>
                        <option>Bank transfer</option>
                      </select>
                    </label>
                  </>
                )}
                <label>
                  Receiving location
                  <select
                    value={
                      receiving || String(record.document.document.h.godown)
                    }
                    onChange={(e) => setReceiving(e.target.value)}
                  >
                    {s.locations
                      .filter(
                        (l) =>
                          l.company_entity_id ===
                          record.document.document.h.company_entity_id,
                      )
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                  </select>
                </label>
                {["owner","admin"].includes(auth.user?.role||"")?<label>Return date<input aria-label="Sales return date" type="date" disabled={busy||uncertain} min={String(record.document.document.h.date)} max={accountingToday()} value={accountingDate} onChange={e=>setAccountingDate(e.target.value)}/></label>:null}
                <label>
                  Reason (optional)
                  <textarea
                    value={reason}
                    disabled={busy || Boolean(op.current)}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <p>
                  Return to{" "}
                  {
                    s.locations.find(
                      (l) => l.id === record.document.document.h.godown,
                    )?.name
                  }
                  . Values use original net prices and prior returns.
                </p>
                <strong>Return value {money(amount)}</strong>
                <Button
                  variant="primary"
                  disabled={
                    busy ||
                    !canReturn ||
                    recoveryBlocked ||
                    !outcome ||
                    (outcome === "Store credit" && !record.customer_id) ||
                    !lines.length ||
                    lines.some(([, l]) => !l.condition)
                  }
                  onClick={() => setReview(true)}
                >
                  {busy
                    ? "Recording…"
                    : outcome === "Exchange"
                      ? "Choose replacement"
                      : `Review return · ${money(amount)}`}
                </Button>
              </>
            )}
          </>
        )}
      </Screen>
      {review && record && !done ? <ReturnSettlement amount={amount} reference={record.invoice_number || String(record.document.document.h.issued_invoice_number || "Original invoice")} customer={visitLabel(record.document)} items={lines.map(([id, value]) => `${value.quantity} ${record.lines?.find(line => line.id === id)?.snapshot.name || "item"}`).join(", ")} outcome={outcome} setOutcome={setOutcome} method={refundMethod} setMethod={setRefundMethod} busy={busy} identified={Boolean(record.customer_id)} error={error} onClose={() => setReview(false)} onConfirm={() => { if (outcome === "Exchange") chooseReplacement(); else void confirm(); }} /> : null}
    </div>
  );
}
