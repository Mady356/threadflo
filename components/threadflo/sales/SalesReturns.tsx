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
import { Screen, SearchInput, Row, Photo, Button, Empty, money } from "../ui";
import "./sales.css";
import "../workflows.css";
export function SalesReturns() {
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
    [outcome, setOutcome] = useState(""),
    [reason, setReason] = useState(""),
    [accountingDate,setAccountingDate]=useState(accountingToday()),
    [refundMethod, setRefundMethod] = useState("Cash"),
    [refundReference, setRefundReference] = useState(""),
    [done, setDone] = useState(false),
    [attempt, setAttempt] = useState(0);
  const op = useRef<Record<string, unknown> | null>(null),
    storageKey = `threadflo:sales:return:${auth.user?.businessId}:${auth.user?.id}`;
  const [uncertain, setUncertain] = useState(false),
    [loading, setLoading] = useState(true);
  const [replacement, setReplacement] = useState<SalesVisit | null>(null);
  useEffect(() => {
    const id = query.get("replacement");
    if (!id || !auth.user) return;
    let live = true;
    void fetch(`/api/sales/visits?id=${id}`)
      .then(async (response) => {
        const remote = await response.json();
        const cached = JSON.parse(
          localStorage.getItem(
            `threadflo:sales:v3:${auth.user!.businessId}:${auth.user!.id}:${id}`,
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
  }, [query, auth.user]);
  useEffect(() => {
    if (!auth.user) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (saved) {
        op.current = saved;
        setUncertain(true);
        setOutcome(saved.payload.outcome);
        setReason(saved.payload.reason || "");
        setAccountingDate(saved.payload.accountingDate||accountingToday());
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
      setError(
        "Could not recover the previous return. Check the original sale before continuing.",
      );
    }
  }, [storageKey, auth.user]);
  function clearOperation() {
    op.current = null;
    setUncertain(false);
    localStorage.removeItem(storageKey);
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
        setDone(true);
        clearOperation();
        setError("");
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
    if (!s.operationalHydrated) return;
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
  }, [s.operationalHydrated, s.activeEntityId, query, attempt]);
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
    amount = lines.reduce((sum, [id, v]) => {
      const l = record?.lines?.find((l) => l.id === id);
      return (
        sum +
        (l ? Math.round(((l.total * v.quantity) / l.quantity) * 100) / 100 : 0)
      );
    }, 0);
  async function confirm() {
    if (!record || busy) return;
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
          outcome,
          reason,
          ...(["owner","admin"].includes(auth.user?.role||"")?{accountingDate}:{}),
          refundMethod,
          refundReference,
          lines: lines.map(([id, l]) => ({ id, ...l })),
        },
      };
    try {
      localStorage.setItem(storageKey, JSON.stringify(op.current));
      setUncertain(true);
      const r = await fetch("/api/sales/visits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(op.current),
        }),
        b = await r.json();
      if (!r.ok) {
        if (r.status < 500) clearOperation();
        throw Error(b.error);
      }
      setRecord(b);
      setDone(true);
      clearOperation();
      s.retryOperationalLoad();
    } catch (e) {
      setError(
        (e instanceof Error ? e.message : "Could not return") +
          (op.current
            ? " · Result uncertain; retry uses the same operation identity."
            : ""),
      );
    } finally {
      setBusy(false);
    }
  }
  function chooseReplacement() {
    if (!record || !auth.user) return;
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
        `threadflo:sales:v3:${auth.user.businessId}:${auth.user.id}:${v.id}`,
        JSON.stringify(v),
      );
      router.push(`/sales/record-sale?visit=${v.id}`);
    } catch {
      setError(
        "Could not retain the return draft on this device. Nothing has been recorded.",
      );
    }
  }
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
            <Button disabled={busy} onClick={reconcile}>
              Check saved return
            </Button>
            <Button disabled={busy} onClick={confirm}>
              Retry same return
            </Button>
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
            <p>
              Original sale {money(record.total)} · recorded / applied{" "}
              {money(record.paid)}
            </p>
            {done ? (
              <>
                <h2>Return recorded</h2>
                <p>
                  {outcome}. Stock condition and the financial resolution are
                  saved.
                </p>
                {outcome === "Exchange" && (
                  <Link
                    className="tf-button tf-primary"
                    href={`/sales/record-sale?exchange=${record.id}`}
                  >
                    Choose replacement items
                  </Link>
                )}
                {outcome === "Store credit" && (
                  <p>
                    Return credit retained against this customer. No cash refund
                    was recorded.
                  </p>
                )}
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
                    <option>Credit note</option>
                    <option>Exchange</option>
                    <option>Balance adjustment</option>
                  </select>
                </label>
                {outcome === "Credit note" ? (
                  <p className="sv-notice">
                    Credit-document issuance and spendable store credit are not
                    interchangeable. The approved credit-note/accounting policy
                    must be configured before issuance.
                  </p>
                ) : null}
                {outcome === "Refund" && (
                  <>
                    <p className="sv-notice">
                      Manager-authorised record of a refund already issued by
                      staff. This does not send money or confirm a provider
                      refund.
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
                      </select>
                    </label>
                    <label>
                      Refund reference / destination (no card details)
                      <input
                        disabled={busy || uncertain}
                        value={refundReference}
                        onChange={(e) => setRefundReference(e.target.value)}
                      />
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
                    !outcome ||
                    outcome === "Credit note" ||
                    !lines.length ||
                    lines.some(([, l]) => !l.condition)
                  }
                  onClick={outcome === "Exchange" ? chooseReplacement : confirm}
                >
                  {busy
                    ? "Recording…"
                    : outcome === "Exchange"
                      ? "Choose replacement"
                      : `Record ${outcome.toLowerCase()} · ${money(amount)}`}
                </Button>
              </>
            )}
          </>
        )}
      </Screen>
    </div>
  );
}
