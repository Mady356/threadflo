"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { SearchInput, Button } from "../ui";
import {
  customerMobile,
  optionalCustomerPhone,
} from "@/lib/threadflo/customer-details";
import { useAuth } from "@/lib/auth";
import { CustomerEditor } from "../CustomerEditor";
type Customer = { id: string; name: string; phone: string };
export function SalesCustomer({
  select,
  entity,
}: {
  select: (customer: Customer) => void;
  entity: string;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]),
    [query, setQuery] = useState(""),
    [name, setName] = useState(""),
    [phone, setPhone] = useState(""),
    [creating, setCreating] = useState(false),
    [newForm, setNewForm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<Customer | null>(null);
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
    async (search: string) => {
      const generation = ++searchGeneration.current;
      setError("");
      try {
        const r = await fetch(
            `/api/sales/customers?q=${encodeURIComponent(search)}`,
          ),
          b = await r.json();
        if (!r.ok) throw Error(b.error);
        if (
          currentScope.current === cacheKey &&
          generation === searchGeneration.current
        )
          setCustomers(b.customers);
      } catch (e) {
        if (
          currentScope.current === cacheKey &&
          generation === searchGeneration.current
        )
          setError(e instanceof Error ? e.message : "Could not load customers");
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
        if (r.status >= 400 && r.status < 500 && r.status !== 408) {
          localStorage.removeItem(cacheKey);
          pending.current = null;
          identity.current = "";
          setUncertain(false);
        }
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
  const matches = customers;
  return (
    <div className="sv-sheet-content">
      <SearchInput
        placeholder="Search by name or phone"
        value={query}
        onChange={setQuery}
      />
      {error && (
        <p role="alert">
          {error}
          <Button onClick={() => void load(query)}>Retry search</Button>
        </p>
      )}
      <div className="sv-customer-results">
        {matches.slice(0, 30).map((c) => (
          <button
            key={c.id}
            aria-pressed={selected?.id === c.id}
            onClick={() => setSelected(c)}
          >
            <strong>{c.name}</strong>
            <small>{c.phone ? `Phone · ${c.phone}` : "No phone added"}</small>
          </button>
        ))}
      </div>
      {!matches.length && <p>No matching customers.</p>}
      {!creating ? (
        <Button
          onClick={() => {
            setNewForm(true);
          }}
        >
          Add new customer
        </Button>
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
      {newForm ? <CustomerEditor key={entity} entity={entity} initial={/^[+\d\s-]+$/.test(query) ? { phone: query } : { name: query }} onClose={() => setNewForm(false)} onSaved={customer => { setNewForm(false); select(customer); }} /> : null}
    </div>
  );
}
