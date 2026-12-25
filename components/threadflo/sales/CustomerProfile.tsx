"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { ProductionFlow } from "../production/ProductionFlow";
import { Button, Sheet, money } from "../ui";
import { CustomerEditor } from "../CustomerEditor";
import type { CustomerContact as Contact } from "@/lib/threadflo/customer-master";
type Profile = {
  customer: Contact;
  purchases: {
    id: string;
    reference: string;
    date: string;
    total: number;
    paid: number;
    returned: number;
    items: { name: string; qty: number }[];
  }[];
  orders: {
    id: string;
    reference: string;
    status: string;
    items: { name: string; quantity: number }[];
  }[];
  notes: { id: string; note: string; created_at: string }[];
};
type Operation = {
  entity: string;
  customer: string;
  action: "edit" | "note";
  operation: string;
  revision: number;
  doc: Record<string, unknown>;
};
export function CustomerProfile({
  entity,
  customer,
  onClose,
  onUpdated,
}: {
  entity: string;
  customer: string;
  onClose: () => void;
  onUpdated: (contact: Contact) => void;
}) {
  const auth = useAuth(),
    cache = `threadflo:customer-profile:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${customer}`;
  const [profile, setProfile] = useState<Profile | null>(null),
    [offset, setOffset] = useState(0),
    [more, setMore] = useState(false),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [editing, setEditing] = useState<Contact | null>(null),
    [adding, setAdding] = useState(false),
    [note, setNote] = useState(""),
    [pending, setPending] = useState<Operation | null>(null),
    [history, setHistory] = useState(false),
    [attempt, setAttempt] = useState(0),
    lock = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (saved?.customer === customer && saved?.entity === entity)
        setPending(saved);
    } catch {
      setError("Customer recovery storage unavailable.");
    }
  }, [cache, customer, entity]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetch(
      `/api/sales/customer-profile?${new URLSearchParams({ entity, customer, offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Customer unavailable");
        if (controller.signal.aborted) return;
        setMore(
          body.purchases.length > 25 ||
            body.orders.length > 25 ||
            body.notes.length > 25,
        );
        const page = {
          ...body,
          purchases: body.purchases.slice(0, 25),
          orders: body.orders.slice(0, 25),
          notes: body.notes.slice(0, 25),
        };
        setProfile((old) =>
          offset && old
            ? {
                ...page,
                purchases: [...old.purchases, ...page.purchases],
                orders: [...old.orders, ...page.orders],
                notes: [...old.notes, ...page.notes],
              }
            : page,
        );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, customer, offset, attempt]);
  async function save(action: Operation["action"]) {
    if (lock.current || !profile) return;
    const request = pending || {
      entity,
      customer,
      action,
      operation: crypto.randomUUID(),
      revision: profile.customer.revision,
      doc:
        action === "edit"
          ? {
              name: editing?.name,
              phone: editing?.phone,
              type: editing?.type,
              contactNote: editing?.contactNote,
            }
          : { note },
    };
    try {
      localStorage.setItem(cache, JSON.stringify(request));
    } catch {
      setError("Could not retain the original request. Nothing submitted.");
      return;
    }
    lock.current = true;
    setPending(request);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/sales/customer-profile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if ([400, 403, 409].includes(response.status)) {
          localStorage.removeItem(cache);
          setPending(null);
        }
        throw Error(body.error || "Customer save not confirmed");
      }
      localStorage.removeItem(cache);
      setPending(null);
      setEditing(null);
      setAdding(false);
      setNote("");
      setOffset(0);
      setAttempt((value) => value + 1);
      onUpdated(body.customer);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const locked = busy || Boolean(pending);
  if (editing && !pending) return <CustomerEditor key={`${entity}:${customer}`} entity={entity} customer={editing} onClose={() => setEditing(null)} onSaved={contact => { setEditing(null); setProfile(old => old ? { ...old, customer: contact } : old); onUpdated(contact); }} />;
  return (
    <ProductionFlow
      label={editing ? "Edit customer" : "Customer"}
      locked={busy}
      onClose={() => {
        if (editing && !pending) setEditing(null);
        else onClose();
      }}
    >
      <header className="wf-task-header">
        <button
          disabled={busy}
          aria-label="Back from customer"
          onClick={() => {
            if (editing && !pending) setEditing(null);
            else onClose();
          }}
        >
          <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
        </button>
        <h1>{editing ? "Edit customer" : "Customer"}</h1>
      </header>
      <div
        className="wf-master-body wf-customer-profile"
        data-figma-node={editing ? "2188:23812" : "2188:22526"}
      >
        {error ? (
          <p role="alert">
            {error}
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Reload customer
            </Button>
          </p>
        ) : null}
        {pending ? (
          <section className="wf-review-card" role="status">
            <p>
              Save status is not confirmed. Check the original request before
              editing.
            </p>
            <Button disabled={busy} onClick={() => void save(pending.action)}>
              Check / retry original save
            </Button>
          </section>
        ) : null}
        {loading ? <p role="status">Loading customer…</p> : null}
        {profile ? (
          editing ? (
            <div className="wf-master-form">
              <fieldset disabled={locked}>
                <label>
                  Name
                  <input
                    maxLength={150}
                    value={editing.name}
                    onChange={(event) =>
                      setEditing({ ...editing, name: event.target.value })
                    }
                  />
                </label>
                <label>
                  Phone (optional)
                  <input
                    type="tel"
                    value={editing.phone || ""}
                    onChange={(event) =>
                      setEditing({ ...editing, phone: event.target.value })
                    }
                  />
                </label>
                <label>
                  Customer type
                  <select
                    value={editing.type}
                    onChange={(event) =>
                      setEditing({
                        ...editing,
                        type: event.target.value as Contact["type"],
                      })
                    }
                  >
                    <option>Retail</option>
                    <option>Wholesale</option>
                  </select>
                </label>
                <label>
                  Contact note (optional)
                  <input
                    maxLength={500}
                    value={editing.contactNote || ""}
                    onChange={(event) =>
                      setEditing({
                        ...editing,
                        contactNote: event.target.value,
                      })
                    }
                  />
                </label>
              </fieldset>
            </div>
          ) : (
            <>
              <section className="wf-review-card">
                <h2>{profile.customer.name}</h2>
                <small>
                  Phone ·{" "}
                  {profile.customer.phone
                    ? `•••• ${profile.customer.phone.slice(-4)}`
                    : "Not added"}
                </small>
                <button
                  className="wf-text-action"
                  disabled={locked}
                  onClick={() => setEditing(structuredClone(profile.customer))}
                >
                  Edit contact ›
                </button>
              </section>
              <h3>From their visits</h3>
              <section className="wf-review-card">
                <strong>Recent purchases</strong>
                {profile.purchases
                  .slice(0, history ? undefined : 3)
                  .map((purchase) => (
                    <Link
                      key={purchase.id}
                      href={`/sales?visit=${purchase.id}`}
                    >
                      <span>
                        <small>{purchase.date} · </small>
                        {purchase.items
                          ?.map((line) => `${line.name} × ${line.qty}`)
                          .join(" + ")}
                        <small> · {money(purchase.total)}</small>
                      </span>
                    </Link>
                  ))}
                {!profile.purchases.length ? (
                  <small>No purchases recorded in this branch.</small>
                ) : null}
                <button
                  className="wf-text-action"
                  onClick={() => setHistory((value) => !value)}
                >
                  {history
                    ? "Hide orders and invoices"
                    : "See orders and invoices ›"}
                </button>
                {history
                  ? profile.orders.map((order) => (
                      <Link
                        href={`/sales/orders?id=${order.id}`}
                        key={order.id}
                      >
                        {shortRefs(order.reference)} · {order.status}
                      </Link>
                    ))
                  : null}
              </section>
              <h3>Notes worth remembering</h3>
              {profile.notes.map((row) => (
                <section className="wf-review-card" key={row.id}>
                  <strong>Customer mentioned</strong>
                  <p>{row.note}</p>
                  <small>
                    Noted during visit ·{" "}
                    {new Date(row.created_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    })}
                  </small>
                </section>
              ))}
              {!profile.notes.length ? (
                <p className="wf-caption">No customer notes added.</p>
              ) : null}
              <Button
                className="wf-add-note"
                disabled={locked}
                onClick={() => setAdding(true)}
              >
                ＋ Add a note
              </Button>
              {more ? (
                <Button
                  disabled={loading}
                  onClick={() => setOffset((value) => value + 25)}
                >
                  Load earlier customer records
                </Button>
              ) : null}
            </>
          )
        ) : null}
      </div>
      {editing ? (
        <footer className="wf-action-bar">
          <Button
            variant="primary"
            disabled={locked || !editing.name.trim()}
            onClick={() => void save("edit")}
          >
            Save changes
          </Button>
        </footer>
      ) : null}
      {adding ? (
        <Sheet
          title="Add a customer note"
          onClose={() => {
            if (!busy) setAdding(false);
          }}
        >
          <div className="wf-customer-note">
            <p className="wf-caption">
              Only save something the customer actually shared.
            </p>
            <textarea
              aria-label="Customer note"
              maxLength={2000}
              rows={6}
              disabled={locked}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <small>Linked to {profile?.customer.name} · Entered by staff</small>
            {error ? <p role="alert">{error}</p> : null}
            <Button
              variant="primary"
              disabled={locked || !note.trim()}
              onClick={() => void save("note")}
            >
              Save note
            </Button>
          </div>
        </Sheet>
      ) : null}
    </ProductionFlow>
  );
}
