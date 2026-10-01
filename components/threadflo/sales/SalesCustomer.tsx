"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { SearchInput, Button } from "../ui";
type Customer = { id: string; name: string; phone: string };
export function SalesCustomer({
  select,
}: {
  select: (customer: Customer) => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]),
    [query, setQuery] = useState(""),
    [name, setName] = useState(""),
    [phone, setPhone] = useState(""),
    [creating, setCreating] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const identity = useRef("");
  const load = useCallback(async (search: string) => {
    setError("");
    try {
      const r = await fetch(`/api/sales/customers?q=${encodeURIComponent(search)}`),
        b = await r.json();
      if (!r.ok) throw Error(b.error);
      setCustomers(b.customers);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load customers");
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(query), 200);
    return () => window.clearTimeout(timer);
  }, [query, load]);
  async function create() {
    if (busy) return;
    setBusy(true);
    if (!identity.current) identity.current = crypto.randomUUID();
    try {
      const r = await fetch("/api/sales/customers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: identity.current, name, phone }),
        }),
        b = await r.json();
      if (!r.ok) {
        if (b.customer)
          setCustomers((c) => [
            b.customer,
            ...c.filter((x) => x.id !== b.customer.id),
          ]);
        throw Error(b.error);
      }
      select(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  const matches = customers;
  return (
    <div className="sv-sheet-content">
      <SearchInput
        placeholder="Customer name or mobile"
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
          <button key={c.id} onClick={() => select(c)}>
            <strong>{c.name}</strong>
            <small>{c.phone}</small>
          </button>
        ))}
      </div>
      {!matches.length && <p>No matching customers.</p>}
      {!creating ? (
        <Button
          onClick={() => {
            setCreating(true);
            if (/^[+\d\s-]+$/.test(query)) setPhone(query);
            else setName(query);
          }}
        >
          Add customer{query ? ` “${query}”` : ""}
        </Button>
      ) : (
        <>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Mobile
            <input
              type="tel"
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
            disabled={busy || !name.trim()}
            onClick={create}
          >
            {busy ? "Saving…" : "Save customer"}
          </Button>
        </>
      )}
      <p className="tf-cap">
        Changing the customer keeps this bill and its current prices.
      </p>
    </div>
  );
}
