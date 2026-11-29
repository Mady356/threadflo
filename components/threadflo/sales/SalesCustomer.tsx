"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { FullScreenTask } from "../FullScreenTask";
import { ApprovedIcon } from "../ApprovedIcon";
import { Button, RecordIdentity, Sheet, TertiaryAction } from "../ui";
import {
  customerMobile,
  optionalCustomerPhone,
} from "@/lib/threadflo/customer-details";
import { useAuth } from "@/lib/auth";
import { CustomerEditor } from "../CustomerEditor";
import { SellCustomerLookup } from "./SellCustomerLookup";
const Scanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(m => m.ProductCodeScannerDialog));
type Customer = { id: string; name: string; phone: string };
type CustomerProps = {
  select: (customer: Customer) => void;
  entity: string;
  close?: () => void;
  current?: string;
  appearance?: "checkout" | "sell";
  hasItems?: boolean;
};
export function SalesCustomer(props: CustomerProps) {
  return props.appearance === "sell" ? (
    <SellCustomerLookup
      {...props}
      close={props.close || (() => {})}
      recovery={<CheckoutSalesCustomer {...props} />}
    />
  ) : (
    <CheckoutSalesCustomer {...props} />
  );
}
function CheckoutSalesCustomer({
  select,
  entity,
  close = () => {},
  current,
  appearance,
}: CustomerProps) {
  const [customers, setCustomers] = useState<Customer[]>([]),
    [query, setQuery] = useState(""),
    [name, setName] = useState(""),
    [phone, setPhone] = useState(""),
    [creating, setCreating] = useState(false),
    [newForm, setNewForm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<Customer | null>(null),
    [loading, setLoading] = useState(true),
    [next, setNext] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const identity = useRef("");
  const auth = useAuth(),
    cacheKey = `threadflo:customer-create:v1:${auth.user?.businessId}:${auth.user?.id}`;
  const pending = useRef<{ id: string; name: string; phone: string } | null>(
      null,
    ),
    [uncertain, setUncertain] = useState(false),
    [recoveryReady, setRecoveryReady] = useState(false);
  const inFlight = useRef(new Set<string>());
  const currentScope = useRef(cacheKey);
  currentScope.current = cacheKey;
  useEffect(() => {
    pending.current = null;
    identity.current = "";
    setRecoveryReady(false);
    setCustomers([]);
    setSelected(null);
    setCreating(false);
    setUncertain(false);
    setBusy(inFlight.current.has(cacheKey));
    setName("");
    setPhone("");
    setQuery("");
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (saved !== null) {
        if (
          !saved?.id ||
          typeof saved.name !== "string" ||
          typeof saved.phone !== "string"
        )
          throw Error("Invalid recovery");
        pending.current = saved;
        identity.current = saved.id;
        setName(saved.name);
        setPhone(saved.phone);
        setCreating(true);
        setUncertain(true);
      }
      setRecoveryReady(true);
    } catch {
      setError(
        "Customer recovery storage unavailable. Resolve any previous save before creating another.",
      );
    }
  }, [cacheKey]);
  const searchGeneration = useRef(0);
  const invalidateSearch = useCallback(() => {
    searchGeneration.current++;
  }, []);
  const load = useCallback(
    async (search: string, offset = 0) => {
      const generation = ++searchGeneration.current;
      setError("");
      setLoading(true);
      try {
        const r = await fetch(
            `/api/sales/customers?q=${encodeURIComponent(search)}&offset=${offset}`,
          ),
          b = await r.json();
        if (!r.ok) {
          if (
            [401, 403].includes(r.status) &&
            currentScope.current === cacheKey &&
            generation === searchGeneration.current
          ) {
            setCustomers([]);
            setSelected(null);
            setNext(null);
          }
          throw Error(b.error);
        }
        if (
          currentScope.current === cacheKey &&
          generation === searchGeneration.current
        ) {
          setCustomers((old) =>
            offset
              ? [
                  ...old,
                  ...b.customers.filter(
                    (c: Customer) => !old.some((o) => o.id === c.id),
                  ),
                ]
              : b.customers,
          );
          setNext(b.next ?? null);
        }
      } catch (e) {
        if (
          currentScope.current === cacheKey &&
          generation === searchGeneration.current
        )
          setError(e instanceof Error ? e.message : "Could not load customers");
      } finally {
        if (
          currentScope.current === cacheKey &&
          generation === searchGeneration.current
        )
          setLoading(false);
      }
    },
    [cacheKey],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => void load(query), 200);
    return () => {
      window.clearTimeout(timer);
      invalidateSearch();
    };
  }, [query, load, invalidateSearch]);
  useEffect(() => {
    if (!selected && current) {
      const match = customers.find((c) => c.id === current);
      if (match) setSelected(match);
    }
  }, [current, customers, selected]);
  async function create() {
    if (inFlight.current.has(cacheKey) || !recoveryReady) return;
    let normalized: string;
    try {
      normalized = optionalCustomerPhone(phone);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy(true);
    inFlight.current.add(cacheKey);
    if (!identity.current) identity.current = crypto.randomUUID();
    if (!pending.current)
      pending.current = {
        id: identity.current,
        name: name.trim(),
        phone: normalized,
      };
    try {
      try {
        localStorage.setItem(cacheKey, JSON.stringify(pending.current));
      } catch {
        pending.current = null;
        identity.current = "";
        throw Error(
          "Could not retain customer save identity. Nothing submitted.",
        );
      }
      setUncertain(true);
      const r = await fetch("/api/sales/customers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pending.current),
        }),
        b = await r.json();
      if (currentScope.current !== cacheKey) return;
      if (!r.ok) {
        if (b.customer)
          setCustomers((c) => [
            b.customer,
            ...c.filter((x) => x.id !== b.customer.id),
          ]);
        // This may replay an older ambiguous save. A later denial is not proof
        // that its original write was absent; never manufacture a new identity.
        throw Error(b.error);
      }
      localStorage.removeItem(cacheKey);
      pending.current = null;
      setUncertain(false);
      select(b);
    } catch (e) {
      if (currentScope.current === cacheKey)
        setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      inFlight.current.delete(cacheKey);
      if (currentScope.current === cacheKey) setBusy(false);
    }
  }
  if (newForm)
    return (
      <CustomerEditor
        key={entity}
        entity={entity}
        appearance={appearance === "checkout" ? "checkout" : "sales-contact"}
        initial={/^[+\d\s-]+$/.test(query) ? { phone: query } : { name: query }}
        onClose={() => setNewForm(false)}
        onSaved={(customer) => {
          setNewForm(false);
          select(customer);
        }}
      />
    );
  const matches = customers;
  if (appearance === "checkout" && !creating) return (
    <FullScreenTask title="Choose customer" node="2956:28555" className="checkout-native-task" onBack={close} footer={<>
      <Button variant="primary" disabled={!selected || busy} onClick={()=>{if(selected) select(selected);}}>Use selected customer</Button>
      <Button disabled={busy} onClick={close}>Cancel</Button>
    </>}>
      <div className="tf-approved-context-search"><ApprovedIcon name="search"/><input aria-label="Search by name or phone" placeholder="Search name or phone" value={query} onChange={e=>setQuery(e.target.value)}/><button type="button" aria-label="Scan customer" onClick={()=>setScanning(true)}><ApprovedIcon name="scan"/></button></div>
      <h2>Matches</h2>
      {error && <p role="alert">{error} <Button onClick={()=>void load(query)}>Retry search</Button></p>}
      <div className="checkout-contact-results" aria-busy={loading}>{matches.map(c=><button type="button" key={c.id} className="tf-directory-row checkout-contact-choice" aria-pressed={selected?.id===c.id} onClick={()=>setSelected(c)}>
        <span aria-hidden="true" className="checkout-choice-dot"/><RecordIdentity name={c.name} detail={c.phone ? "Phone · •••• "+c.phone.slice(-4) : "No phone added"}/>
      </button>)}</div>
      {loading ? <p role="status">Loading customers…</p> : !matches.length && !error && <p>No matching customers.</p>}
      {next !== null && <Button disabled={loading} onClick={()=>void load(query,next)}>Load more customers</Button>}
      <button type="button" className="checkout-add-customer" onClick={()=>setNewForm(true)}><span aria-hidden="true">+ </span>Add new customer</button>
      {scanning && <Scanner open title="Scan customer" manualPlaceholder="Enter name or phone" onClose={()=>setScanning(false)} onScanValue={async value=>{setQuery(value.trim());setScanning(false);return true;}}/>}
    </FullScreenTask>
  );
  return (
    <div className="sales-v2-customer-sheet" data-figma-node="2455:8043">
      <Sheet
        title={creating ? "Recover customer save" : "Choose customer"}
        onClose={close}
        paused={busy}
        initialFocus="container"
        closeIcon="customer-close"
      >
        <label className="sales-v2-customer-search">
          <span>Search by name or phone</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
        </label>
        {error && (
          <p role="alert">
            {error}
            <Button onClick={() => void load(query)}>Retry search</Button>
          </p>
        )}
        <h3 className="sales-v2-customer-matches">MATCHES</h3>
        <div className="sv-customer-results" aria-busy={loading}>
          {matches.map((c) => (
            <button
              key={c.id}
              aria-pressed={selected?.id === c.id}
              onClick={() => setSelected(c)}
            >
              <strong>{c.name}</strong>
              <small>
                {c.phone
                  ? `Phone · •••• ${c.phone.slice(-4)}`
                  : "No phone added"}
              </small>
              {selected?.id === c.id ? <span aria-hidden="true">✓</span> : null}
            </button>
          ))}
        </div>
        {loading ? (
          <p role="status">Loading customers…</p>
        ) : !matches.length && !error ? (
          <p>No matching customers.</p>
        ) : null}
        {next !== null ? (
          <Button disabled={loading} onClick={() => void load(query, next)}>
            Load more customers
          </Button>
        ) : null}
        {!creating ? (
          <TertiaryAction
            onClick={() => {
              setNewForm(true);
            }}
          >
            Add new customer
          </TertiaryAction>
        ) : (
          <>
            <label>
              Name
              <input
                disabled={busy || uncertain}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Phone (optional)
              <input
                type="tel"
                disabled={busy || uncertain}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            {customers.some(
              (c) => c.name.toLowerCase() === name.trim().toLowerCase(),
            ) && (
              <p>
                A customer with this name exists. Check before adding another.
              </p>
            )}
            <Button
              variant="primary"
              disabled={
                !recoveryReady ||
                busy ||
                !name.trim() ||
                (Boolean(phone.trim()) && !customerMobile(phone))
              }
              onClick={create}
            >
              {busy
                ? "Saving…"
                : uncertain
                  ? "Check original customer save"
                  : "Save customer"}
            </Button>
          </>
        )}
        {!creating ? (
          <footer className="tf-customer-choice-footer">
            <strong>
              {selected ? `Selected · ${selected.name}` : "Choose a customer"}
            </strong>
            <Button
              variant="primary"
              disabled={!selected}
              onClick={() => {
                if (selected) select(selected);
              }}
            >
              Use this customer
            </Button>
            <small>Customer name required · phone optional</small>
          </footer>
        ) : null}
      </Sheet>
    </div>
  );
}
