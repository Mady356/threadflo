"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  customerCustodyRecord,
  customerCustodyIntent,
  customerCustodyDraft,
  custodyDate,
  custodyIssueReference,
  custodyInvoiceSummary,
  type CustomerCustodyRecord,
  type CustomerCustodyIntent,
} from "@/lib/threadflo/sales-custody-display";
import type { TaxProfile } from "@/lib/tax/classification";
import { custodyWorkerReceiptUrl } from "@/lib/threadflo/sales-custody-worker-receipt";
import { TaskHeader, Button, Sheet, NewAction, Photo, RecordIdentity, money } from "../ui";
import { SalesCustomer } from "./SalesCustomer";
import {
  OrderReferencePhotos,
  orderReferenceUrl,
} from "./OrderReferencePhotos";
import { FullScreenTask } from "../FullScreenTask";
import "./sales-v2.css";
import "./custody.css";
type Custody = CustomerCustodyRecord["custody"];
type State = CustomerCustodyRecord;
type Intent = CustomerCustodyIntent;
type Service = {
  id: string;
  name: string;
  code: string;
  unit: string;
  profile: TaxProfile;
};
const labels = {
  received: "Received from customer",
  with_karigar: "With karigar",
  ready: "Work ready",
  handed_over: "Handed to customer",
};
export function CustomerCustody() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    params = useSearchParams();
  return (
    <CustomerCustodyWorkspace
      key={`${auth.user?.businessId}:${auth.user?.id}:${boot.data?.activeEntityId}:${params.get("id") || params.get("new") || "list"}`}
    />
  );
}
function CustomerCustodyWorkspace() {
  const params = useSearchParams(),
    router = useRouter(),
    auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    business = auth.user?.businessId || "",
    user = auth.user?.id || "",
    id = params.get("id") || "",
    history = params.get("history") === "1",
    isNew = params.get("new") === "1";
  const key = `threadflo:customer-custody:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${id || "new"}`;
  const [state, setState] = useState<State | null>(null),
    [list, setList] = useState<Custody[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [attempt, setAttempt] = useState(0),
    [pending, setPending] = useState<Intent | null>(null);
  const [invoiceRecord, setInvoiceRecord] = useState<VisitRecord | null>(null),
    [invoiceError, setInvoiceError] = useState("");
  const [draft, setDraft] = useState({
      id: "",
      serviceLineId: "",
      referenceAssets: [] as string[],
      customer: { id: "", name: "", phone: "" },
      garment: "",
      instructions: "",
      quote: "",
      location: "",
    }),
    [sheet, setSheet] = useState<
      "customer" | "issue" | "receive" | "handover" | "invoice" | null
    >(null),
    [workers, setWorkers] = useState<{ id: string; name: string }[]>([]),
    [worker, setWorker] = useState(""),
    [services, setServices] = useState<Service[]>([]),
    [service, setService] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false),
    [editingQuote, setEditingQuote] = useState(false);
  const lock = useRef(false),
    alive = useRef(true);
  const bootstrapRef = useRef(boot.data);
  bootstrapRef.current = boot.data;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!entity || !user || !business) return;
    const controller = new AbortController();
    setState(null);
    setList([]);
    setError("");
    setLoaded(false);
    setPending(null);
    setSheet(null);
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (
        saved !== null &&
        (typeof saved !== "object" ||
          Array.isArray(saved) ||
          (!Object.hasOwn(saved, "draft") && !Object.hasOwn(saved, "pending")))
      )
        throw Error("Malformed retained service request");
      if (saved?.pending) {
        setPending(
          customerCustodyIntent(saved.pending, {
            entity,
            id: id || saved.draft?.id,
          }),
        );
      }
      if (isNew)
        setDraft(
          saved && Object.hasOwn(saved, "draft")
            ? customerCustodyDraft(saved.draft, crypto.randomUUID())
            : {
                id: crypto.randomUUID(),
                serviceLineId: crypto.randomUUID(),
                referenceAssets: [],
                customer: { id: "", name: "", phone: "" },
                garment: "",
                instructions: "",
                quote: "",
                location:
                  bootstrapRef.current?.locations.find(
                    (l) => l.company_entity_id === entity,
                  )?.id || "",
              },
        );
    } catch {
      setError(
        "Could not recover the original service request. Resolve device storage before submitting.",
      );
      return;
    }
    if (isNew) {
      setLoaded(true);
      return;
    }
    void fetch(
      `/api/sales/custody?${new URLSearchParams({ entity, ...(id ? { id } : {}) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error);
        if (!controller.signal.aborted) {
          if (id) setState(customerCustodyRecord(b, { business, entity, id }));
          else setList(b.items || []);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoaded(true);
      });
    return () => controller.abort();
  }, [entity, id, isNew, user, business, key, attempt]);
  const invoiceId = state?.invoice?.visitId || "";
  useEffect(() => {
    setInvoiceRecord(null);
    setInvoiceError("");
    if (!invoiceId || !state) return;
    const controller = new AbortController(),
      original = state;
    void fetch(`/api/sales/visits?id=${encodeURIComponent(invoiceId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Saved service invoice unavailable.");
        custodyInvoiceSummary(body, original);
        if (!controller.signal.aborted) setInvoiceRecord(body);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setInvoiceError((e as Error).message);
      });
    return () => controller.abort();
  }, [invoiceId, state, attempt]);
  useEffect(() => {
    if (!loaded || !isNew) return;
    try {
      localStorage.setItem(key, JSON.stringify({ draft, pending }));
    } catch {
      setError(
        "Device storage unavailable. Keep this draft open and do not submit.",
      );
    }
  }, [loaded, isNew, key, draft, pending]);
  useEffect(() => {
    if (!entity || !["issue", "invoice"].includes(sheet || "")) return;
    const controller = new AbortController();
    const kind = sheet === "issue" ? "workers" : "services";
    setError("");
    setWorkers([]);
    setServices([]);
    setWorker("");
    setService("");
    void fetch(
      `/api/sales/custody?${new URLSearchParams({ entity, [kind]: "1" })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error);
        if (!controller.signal.aborted) {
          setWorkers(b.workers || []);
          setServices(b.items || []);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [sheet, entity]);
  async function send(intent: Intent, firstAttempt = false) {
    const r = await fetch("/api/sales/custody", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      }),
      body = await r.json();
    if (!alive.current) return;
    if (!r.ok) {
      if (firstAttempt && body.outcome === "not_applied") {
        setPending(null);
        localStorage.setItem(key, JSON.stringify({ draft }));
      }
      throw Error(body.error || "Check the original service operation.");
    }
    const accepted = customerCustodyRecord(body, {
      business,
      entity,
      id: intent.id,
    });
    localStorage.removeItem(key);
    setPending(null);
    setState(accepted);
    setSheet(null);
    router.replace(`/sales/services?id=${intent.id}`, {scroll:false});
  }
  async function commit(request: Record<string, unknown>) {
    if (lock.current || pending) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const intent = {
        entity,
        id: state?.custody.id || draft.id,
        operation: crypto.randomUUID(),
        request,
      };
      localStorage.setItem(key, JSON.stringify({ draft, pending: intent }));
      setPending(intent);
      await send(intent, true);
    } catch (e) {
      setSheet(null);
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function recover(retry = false) {
    if (!pending || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await fetch(
          `/api/sales/custody?${new URLSearchParams({ entity, id: pending.id, operation: pending.operation })}`,
          { cache: "no-store" },
        ),
        body = await r.json();
      if (!alive.current) return;
      if (!r.ok) throw Error(body.error);
      if (body.result) {
        const accepted = customerCustodyRecord(body.result, {
          business,
          entity,
          id: pending.id,
        });
        localStorage.removeItem(key);
        setPending(null);
        setState(accepted);
        router.replace(`/sales/services?id=${pending.id}`, {scroll:false});
      } else if (retry && body.confirmedAbsent === true) await send(pending);
      else
        setError(
          "No committed result found. Retry preserves this same service request.",
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function checkout() {
    if (!state || !auth.user || lock.current) return;
    const selected = services.find((s) => s.id === service);
    if (!selected) return;
    try {
      const visitId = crypto.randomUUID(),
        now = new Date().toISOString(),
        c = state.custody;
      const visit: SalesVisit = {
        id: visitId,
        revision: 0,
        status: "active",
        createdAt: now,
        updatedAt: now,
        operator: auth.user.id,
        document: {
          id: visitId,
          form: "si",
          h: {
            date: accountingToday(),
            acc_date: accountingToday(),
            company_entity_id: entity,
            godown: c.location_id,
            party: state.customer.id,
            customer_name: state.customer.name,
            mobile: state.customer.phone,
            seller_gstin:
              boot.data?.entities.find((e) => e.id === entity)?.gstin || "",
            tax_inclusive: true,
            supply_mode: "pickup",
            retail_workflow_version: 1,
            sale_type: "Retail",
            custody_reference: state.reference,
          },
          lines: [
            {
              id: crypto.randomUUID(),
              pid: selected.id,
              name: selected.name,
              code: selected.code,
              qty: 1,
              unit: selected.unit,
              rate: Number(c.quote),
              custom: true,
              serviceOnly: true,
              sourceCustodyId: c.id,
              sourceCustodyRevision: c.revision,
              custodyGarment: c.garment,
              tax_profile: JSON.stringify(selected.profile),
              handover: "Collect later",
              handoverExplicit: true,
            },
          ],
          conf: {},
          history: [],
        },
        context: { buyingFor: "", age: "", occasion: "", budget: "" },
        reactions: {},
        requests: [],
        filters: {
          query: "",
          category: "",
          occasion: "",
          liked: false,
          maxPrice: "",
        },
        view: "items",
        scroll: 0,
        payments: [],
        noPurchaseReason: "",
      };
      localStorage.setItem(
        `threadflo:sales:v3:${auth.user.businessId}:${auth.user.id}:${entity}:${visitId}`,
        JSON.stringify(visit),
      );
      router.push(`/sales?visit=${visitId}&checkout=1`, {scroll:false});
    } catch {
      setError("Could not retain the service checkout. Nothing invoiced.");
    }
  }
  const c = state?.custody,
    locked = busy || photoBusy || Boolean(pending),
    location =
      boot.data?.locations.find(
        (l) => l.id === (c?.location_id || draft.location),
      )?.name || "Choose godown";
  const issueReference = state ? custodyIssueReference(state) : null;
  let issueUrl: string | null = null;
  if (state?.issueReceipt) {
    try {
      issueUrl = custodyWorkerReceiptUrl(state);
    } catch {
      // An incomplete historical source stays readable, never a fake PDF.
    }
  }
  const issueSource = issueUrl ? (
    <a href={issueUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open worker custody receipt ${issueReference}`}>
      {issueReference}
    </a>
  ) : issueReference;
  const status =
    c?.stage === "received"
      ? `Received · ${location}`
      : c?.stage === "with_karigar"
        ? <>With karigar{issueReference ? <> · {issueSource}</> : null}</>
        : c?.stage === "ready"
          ? `Received back · ${location}`
          : history
            ? "Handed over · custody closed"
            : "Handover confirmed";
  let invoiceSummary: ReturnType<typeof custodyInvoiceSummary> | null = null;
  if (invoiceRecord && state)
    try {
      invoiceSummary = custodyInvoiceSummary(invoiceRecord, state);
    } catch {}
  const handover = state?.events.find(event => event.action === "handover");
  if (c?.stage === "ready" && state && !state.invoice && !history && !sheet && !locked && !error) {
    const done = () => router.push("/sales/services");
    const eventLabels: Record<string,string> = { intake: "Received", issue: "Issued", receive: "Received back" };
    return <FullScreenTask title="Sales Order" context={state.reference + " · " + state.customer.name}
      node="2959:32824" className="checkout-native-task closed-garment-record" onBack={done}
      footer={<><Button variant="primary" onClick={() => setSheet("invoice")}>Service checkout</Button><Button onClick={done}>Done</Button></>}>
      <small className="invoice-register-status">Work received back from karigar</small>
      <div className="tf-directory-row"><RecordIdentity name={c.garment} detail="Customer-owned · 1 piece" /></div>
      <h2>Garment history</h2>
      {state.events.filter(event => eventLabels[event.action]).map(event => {
        const detail = event.action === "intake" ? "From " + state.customer.name : event.action === "issue"
          ? issueReference || "Issued to karigar" : "At " + location;
        return <Link key={event.id} className="tf-directory-row" href={`/sales/services?id=${c.id}&history=1`}>
          <RecordIdentity name={custodyDate(event.at) + " · " + eventLabels[event.action]} detail={detail} />
          <span aria-hidden="true">›</span></Link>;
      })}
      <div className="tf-review-value"><span>Service charge</span><span>{money(c.quote)}</span></div>
    </FullScreenTask>;
  }
  if (c?.stage === "handed_over" && state?.invoice && invoiceSummary && handover && !history && !locked && !error && !invoiceError) {
    const done = () => router.push("/sales/services");
    const completeHistory = ["intake", "issue", "receive", "handover"].every(action =>
      state.events.some(event => event.action === action));
    return <FullScreenTask title="Sales Order" context={state.reference + " · " + state.customer.name}
      className="checkout-native-task closed-garment-record" node="2959:33067" onBack={done}
      footer={<Button variant="primary" onClick={done}>Done</Button>}>
      <small className="invoice-register-status">Handed over · complete</small>
      <div className="tf-directory-row"><RecordIdentity name={c.garment} detail="Customer-owned · 1 garment" /></div>
      <div className="tf-review-value"><span>Handover</span><span>{custodyDate(handover.at)} · {state.customer.name}</span></div>
      <Link className="tf-directory-row" href={`/sales?visit=${state.invoice.visitId}`}>
        <RecordIdentity name="Service invoice" detail={state.invoice.reference + " · " + money(invoiceSummary.total) + " " + invoiceSummary.status} />
        <span aria-hidden="true">›</span>
      </Link>
      <Link className="tf-directory-row" href={`/sales/services?id=${c.id}&history=1`}>
        <RecordIdentity name="Garment history" detail={completeHistory ? "Received, issued, returned and handed over" : "View recorded custody events"} />
        <span aria-hidden="true">›</span>
      </Link>
    </FullScreenTask>;
  }
  return (
    <section
      className={`sales-v2-custody tf-custody ${isNew ? "tf-custody-intake" : "tf-custody-record"}`}
      data-figma-node={
        history
          ? "2548:14098"
          : c?.stage === "handed_over"
            ? "2548:13685"
            : isNew
              ? "2959:32769"
              : c?.stage === "with_karigar"
                ? "2548:13562"
                : c?.stage === "ready"
                  ? "2548:13588"
                  : "2548:13536"
      }
    >
      <TaskHeader
        title={
          history
            ? "Service history"
            : isNew
              ? "Alteration intake"
              : c
                ? labels[c.stage]
                : "Alteration services"
        }
        context={
          state
            ? `${state.reference} · ${state.customer.name}`
            : draft.customer.name || "Customer-owned garment"
        }
        back={
          history
            ? `/sales/services?id=${id}`
            : id || isNew
              ? "/sales/services"
              : "/more"
        }
        action={
          !id && !isNew ? (
            <NewAction onClick={() => router.push("/sales/services?new=1")} />
          ) : undefined
        }
      />
      <div className="sales-v2-custody-scroll">
        {error ? (
          <div role="alert" className="sales-v2-warning">
            {error}
            {!loaded || (!state && !isNew) ? (
              <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
            ) : null}
          </div>
        ) : null}
        {pending ? (
          <div className="sales-v2-warning">
            <Button disabled={busy} onClick={() => void recover()}>
              Check saved result
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              Retry same operation
            </Button>
          </div>
        ) : null}
        {!loaded && !error ? (
          <p role="status">Opening customer garment services…</p>
        ) : null}
        {loaded && isNew ? (
          <>
            <button className="tf-directory-row custody-intake-customer" disabled={locked} onClick={() => setSheet("customer")}>
              <RecordIdentity name={draft.customer.name || "Choose customer"} detail={draft.customer.phone ? "Phone · •••• " + draft.customer.phone.slice(-4) : "Customer"} />
              <span aria-hidden="true">›</span>
            </button>
            <label className="sales-v2-custody-field">
              <small>Customer garment</small>
              <span className="tf-custody-garment-description">
                <span className="tf-custody-garment-editor">
                  <span aria-hidden="true">{draft.garment || " "}</span>
                  <input
                    aria-label="Garment"
                    value={draft.garment}
                    maxLength={500}
                    disabled={locked}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, garment: e.target.value }))
                    }
                  />
                </span>
                <span aria-hidden="true"> · 1 piece</span>
              </span>
            </label>
            <label className="sales-v2-custody-field">
              <small>Work</small>
              <input
                value={draft.instructions}
                maxLength={10000}
                disabled={locked}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, instructions: e.target.value }))
                }
              />
            </label>
            <label className="sales-v2-custody-field">
              <small>Service charge</small>
              <input
                value={
                  editingQuote
                    ? draft.quote
                    : draft.quote
                      ? money(Number(draft.quote))
                      : ""
                }
                type="text"
                inputMode="decimal"
                onFocus={() => setEditingQuote(true)}
                onBlur={() => setEditingQuote(false)}
                disabled={locked}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    quote: e.target.value.replace(/[₹,]/g, ""),
                  }))
                }
              />
            </label>
            <label className="custody-intake-location">
              <span>Receive at</span>
              <select
                value={draft.location}
                disabled={locked}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, location: e.target.value }))
                }
              >
                {boot.data?.locations
                  .filter((l) => l.company_entity_id === entity)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </label>
            <OrderReferencePhotos
              entity={entity}
              order={draft.id}
              line={draft.serviceLineId}
              assets={draft.referenceAssets}
              compact
              label="Garment photo"
              detail="Add photo"
              disabled={busy || Boolean(pending)}
              onBusyChange={setPhotoBusy}
              onChange={(referenceAssets) =>
                setDraft((d) => ({ ...d, referenceAssets }))
              }
            />
            <p className="sales-v2-custody-footnote">
              This garment belongs to the customer and is never shown for sale.
            </p>
          </>
        ) : c && state ? (
          <>
            <div className="sales-v2-custody-context">
              <h2>{shortRefs(state.reference)}</h2>
              <small>{status}</small>
              <p>
                {state.customer.name}
                {state.customer.phone
                  ? ` · •••• ${state.customer.phone.slice(-4)}`
                  : ""}
              </p>
            </div>
            <h3>Customer garment</h3>
            <div className="sales-v2-custody-field">
              <small>Description</small>
              <strong>{c.garment} · 1 piece</strong>
            </div>
            <div className="sales-v2-custody-work">
              <small>Work requested</small>
              <strong>{c.instructions}</strong>
            </div>
            {state.referenceAssets?.length ? (
              <div className="sales-v2-reference-photos">
                <div>
                  {state.referenceAssets.map((asset) => (
                    <a
                      key={asset}
                      href={orderReferenceUrl(
                        entity,
                        c.order_id,
                        c.service_line_id,
                        asset,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open original garment photo"
                    >
                      <Photo
                        src={orderReferenceUrl(
                          entity,
                          c.order_id,
                          c.service_line_id,
                          asset,
                        )}
                      />
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
            <h3 className="tf-custody-history-title">Custody</h3>
            {(["intake", "issue", "receive", "handover"] as const).map(
              (action) => {
                const event = state.events.find((e) => e.action === action);
                return (
                  <p
                    key={action}
                    className={`sales-v2-custody-event${event ? "" : " pending"}`}
                  >
                    {event ? `${custodyDate(event.at)} · ` : ""}
                    {action === "intake"
                      ? "Received from customer"
                      : action === "issue"
                        ? event
                          ? <>Sent to karigar{issueReference ? <> · {issueSource}</> : null}</>
                          : "Not yet sent to karigar"
                        : action === "receive"
                          ? event
                            ? "Received back from karigar"
                            : "Not yet returned"
                          : event
                            ? `Handed to ${state.customer.name.split(/\s+/)[0] || "customer"}`
                            : "Handover pending"}
                  </p>
                );
              },
            )}
            <div className="sales-v2-custody-quote">
              {state.invoice
                ? invoiceSummary
                  ? `${state.invoice.reference} · ${money(invoiceSummary.total)} ${invoiceSummary.status}`
                  : `${state.invoice.reference} · ${invoiceError ? "Invoice details unavailable" : "Opening saved invoice…"}`
                : `Service charge · ${money(c.quote)}`}
            </div>
            {c.stage === "handed_over" && !history ? (
              <Link
                className="tf-custody-history-link"
                href={`/sales/services?id=${c.id}&history=1`}
              >
                View custody history ›
              </Link>
            ) : null}
          </>
        ) : !isNew && loaded ? (
          <>
            {list.map((item) => (
              <Link
                className="so-order-row"
                key={item.id}
                href={`/sales/services?id=${item.id}`}
              >
                <strong>{item.garment}</strong>
                <small>
                  {labels[item.stage]} · {money(item.quote)} ›
                </small>
              </Link>
            ))}
            {!list.length && !error ? (
              <p>No customer garments in custody.</p>
            ) : null}
            <Link
              className="sales-v2-text"
              href="/sales?view=alteration-pending"
            >
              Existing sale alterations ›
            </Link>
          </>
        ) : null}
      </div>
      {isNew || c ? (
        <footer className="sales-v2-custody-footer">
          <strong>
            {history
              ? `${state?.reference} · history recorded`
              : isNew
                ? `1 garment · ${money(Number(draft.quote) || 0)}`
                : c?.stage === "with_karigar"
                  ? "1 piece with karigar"
                  : c?.stage === "ready"
                    ? "1 garment ready for handover"
                    : c?.stage === "handed_over"
                      ? `Custody closed${state?.invoice ? ` · ${state.invoice.reference} issued` : ""}`
                      : "1 piece in custody · no stock sale"}
          </strong>
          {isNew ? (
            <Button
              variant="primary"
              disabled={
                locked ||
                !loaded ||
                !draft.customer.id ||
                !draft.garment.trim() ||
                !draft.instructions.trim() ||
                !draft.location ||
                !draft.quote ||
                !Number.isFinite(Number(draft.quote)) ||
                Number(draft.quote) < 0
              }
              onClick={() =>
                void commit({
                  action: "intake",
                  revision: 0,
                  customer: draft.customer.id,
                  location: draft.location,
                  garment: draft.garment,
                  instructions: draft.instructions,
                  quote: Number(draft.quote),
                  received: true,
                  serviceLineId: draft.serviceLineId,
                  referenceAssets: draft.referenceAssets,
                })
              }
            >
              Take in garment
            </Button>
          ) : state?.invoice &&
            (c?.stage === "ready" || c?.stage === "handed_over") ? (
            <Button
              variant="primary"
              disabled={locked}
              onClick={() =>
                router.push(`/sales?visit=${state.invoice!.visitId}`)
              }
            >
              View service invoice
            </Button>
          ) : c && c.stage !== "handed_over" ? (
            <Button
              variant="primary"
              disabled={locked}
              onClick={() =>
                setSheet(
                  c.stage === "received"
                    ? "issue"
                    : c.stage === "with_karigar"
                      ? "receive"
                      : state?.invoice
                        ? "handover"
                        : "invoice",
                )
              }
            >
              {c.stage === "received"
                ? "Send to karigar"
                : c.stage === "with_karigar"
                  ? "Record work received"
                  : state?.invoice
                    ? "Confirm customer handover"
                    : "Invoice service"}
            </Button>
          ) : null}
        </footer>
      ) : null}
      {sheet ? (
        <Sheet
          title={
            sheet === "customer"
              ? "Choose customer"
              : sheet === "issue"
                ? "Send customer garment"
                : sheet === "receive"
                  ? "Receive customer garment"
                  : sheet === "handover"
                    ? "Customer handover"
                    : "Service classification"
          }
          paused={busy}
          onClose={() => setSheet(null)}
        >
          {sheet === "customer" ? (
            <SalesCustomer
              entity={entity}
              select={(customer) => {
                setDraft((d) => ({ ...d, customer }));
                setSheet(null);
              }}
            />
          ) : sheet === "invoice" ? (
            <>
              <p>
                Choose the service. Nothing is sold from stock.
              </p>
              <select
                aria-label="Reviewed service"
                value={service}
                onChange={(e) => setService(e.target.value)}
              >
                <option value="">Choose service</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · SAC {s.profile.hsn}
                  </option>
                ))}
              </select>
              {!services.length ? (
                <p>
                  No reviewed service classification. An authorised user must
                  configure it in Item Master.
                </p>
              ) : null}
              <Button
                variant="primary"
                disabled={!service || locked}
                onClick={checkout}
              >
                Continue to service checkout
              </Button>
            </>
          ) : (
            <>
              {sheet === "issue" ? (
                <select
                  aria-label="Karigar"
                  value={worker}
                  onChange={(e) => setWorker(e.target.value)}
                >
                  <option value="">Choose job worker</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              ) : null}
              <p>
                {sheet === "issue"
                  ? "Confirm this customer garment has physically been sent to the selected worker."
                  : sheet === "receive"
                    ? `Confirm the garment has physically returned at ${location}.`
                    : "Confirm this garment has physically been handed to the customer. This is not a money receipt."}
              </p>
              <Button
                variant="primary"
                disabled={locked || (sheet === "issue" && !worker)}
                onClick={() =>
                  void commit({
                    action: sheet,
                    revision: c?.revision,
                    confirmed: true,
                    ...(sheet === "issue"
                      ? { karigar: worker }
                      : sheet === "receive"
                        ? { location: c?.location_id }
                        : {}),
                  })
                }
              >
                Confirm{" "}
                {sheet === "issue"
                  ? "sent to karigar"
                  : sheet === "receive"
                    ? "work received"
                    : "handover"}
              </Button>
            </>
          )}
        </Sheet>
      ) : null}
    </section>
  );
}
