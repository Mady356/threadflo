"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import type { CustomerContact } from "@/lib/threadflo/customer-master";
import { CustomerEditor, CustomerIdentity } from "./CustomerEditor";
import { Button } from "./ui";

function Back({ href, label }: { href: string; label: string }) {
  return (
    <Link className="wf-back" href={href} aria-label={label}>
      <img
        src="/approved/icons/people-back.svg"
        width="20"
        height="20"
        alt=""
      />
    </Link>
  );
}
export function Customers() {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedCustomers
      key={`${auth.user?.id}:${auth.user?.businessId}:${entity}`}
      entity={entity}
    />
  );
}
function ScopedCustomers({ entity }: { entity: string }) {
  const router = useRouter(),
    params = useSearchParams(),
    query = params.get("q") || "";
  const [rows, setRows] = useState<CustomerContact[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [adding, setAdding] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(
      () =>
        void fetch(
          `/api/workspace/customers?${new URLSearchParams({ entity, q: query, offset: String(offset) })}`,
          { signal: controller.signal, cache: "no-store" },
        )
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok)
              throw Error(body.error || "Customers unavailable.");
            if (controller.signal.aborted) return;
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.customers.filter(
                      (row: CustomerContact) =>
                        !old.some((item) => item.id === row.id),
                    ),
                  ]
                : body.customers,
            );
            setNext(body.next);
          })
          .catch((reason) => {
            if (!controller.signal.aborted) setError(reason.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          }),
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, query, offset, attempt]);
  const returnPath = `/more/customers${query ? `?q=${encodeURIComponent(query)}` : ""}`;
  return (
    <section
      className="wf-master-screen wf-people"
      data-figma-node="2188:12347"
    >
      <header className="wf-task-header">
        <Back href="/more" label="Back to More" />
        <h1>Customers</h1>
        <Button
          variant="primary"
          disabled={!entity}
          onClick={() => setAdding(true)}
        >
          + New
        </Button>
      </header>
      <div className="wf-master-body">
        <label className="wf-people-search">
          <img
            src="/approved/icons/people-search.svg"
            width="20"
            height="20"
            alt=""
          />
          <input
            aria-label="Search customers"
            placeholder="Search name, phone or code"
            value={query}
            maxLength={150}
            onChange={(e) => {
              const q = e.target.value;
              setOffset(0);
              setRows([]);
              router.replace(
                q
                  ? `/more/customers?q=${encodeURIComponent(q)}`
                  : "/more/customers",
              );
            }}
          />
        </label>
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Retry customers
            </Button>
          </div>
        ) : null}
        {loading ? <p role="status">Loading customers…</p> : null}
        {!loading && !error && !rows.length ? (
          <p>{query ? "No matching customers." : "No customers added yet."}</p>
        ) : null}
        <div className="wf-people-list">
          {rows.map((customer) => (
            <Link
              className="wf-person-row"
              key={customer.id}
              href={`/more/customers/${customer.id}?return=${encodeURIComponent(returnPath)}`}
            >
              <CustomerIdentity customer={customer} directory />
              <img
                src="/approved/icons/people-chevron.svg"
                width="20"
                height="20"
                alt=""
              />
            </Link>
          ))}
        </div>
        {next !== null ? (
          <Button disabled={loading} onClick={() => setOffset(next)}>
            Load more customers
          </Button>
        ) : null}
        <Link className="wf-text-action" href="/more/customers/legacy">
          Legacy contact records
        </Link>
      </div>
      {adding ? (
        <CustomerEditor
          key={entity}
          entity={entity}
          onClose={() => setAdding(false)}
          onSaved={(customer) => {
            try {
              sessionStorage.setItem(
                `threadflo:customer-created:v1:${entity}:${customer.id}`,
                "1",
              );
            } catch {
              /* The saved contact remains available without a transient notice. */
            }
            setAdding(false);
            router.push(
              `/more/customers/${customer.id}?return=${encodeURIComponent(returnPath)}`,
            );
          }}
        />
      ) : null}
    </section>
  );
}

export function CustomerMasterDetail({ id }: { id: string }) {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedCustomerDetail
      key={`${auth.user?.id}:${auth.user?.businessId}:${entity}:${id}`}
      entity={entity}
      id={id}
    />
  );
}
function ScopedCustomerDetail({ entity, id }: { entity: string; id: string }) {
  const params = useSearchParams(),
    rawReturn = params.get("return") || "",
    back = /^\/more\/customers(?:\?[^#]*)?$/.test(rawReturn)
      ? rawReturn
      : "/more/customers";
  const [customer, setCustomer] = useState<CustomerContact | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState(false),
    [created, setCreated] = useState(false);
  useEffect(() => {
    try {
      const key = `threadflo:customer-created:v1:${entity}:${id}`;
      if (sessionStorage.getItem(key) === "1") {
        setCreated(true);
        sessionStorage.removeItem(key);
      }
    } catch {
      /* The persisted contact does not depend on the transient notice. */
    }
  }, [entity, id]);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setCustomer(null);
    void fetch(
      `/api/sales/customer-profile?${new URLSearchParams({ entity, customer: id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Customer unavailable.");
        if (!controller.signal.aborted) setCustomer(body.customer);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, attempt]);
  return (
    <section
      className="wf-master-screen wf-people"
      data-figma-node="2188:17498"
    >
      <header className="wf-task-header">
        <Back href={back} label="Back to Customers" />
        <h1>Customer details</h1>
        {customer ? (
          <Button onClick={() => setEditing(true)}>Edit</Button>
        ) : null}
      </header>
      <div className="wf-master-body wf-people-detail">
        {created && customer ? (
          <p className="more-save-confirmation" role="status">
            Customer added
          </p>
        ) : null}
        {loading ? <p role="status">Loading customer…</p> : null}
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Retry customer
            </Button>
          </div>
        ) : null}
        {customer ? (
          <>
            <CustomerIdentity customer={customer} />
            <PeopleDatum
              label="Phone"
              value={
                customer.phone
                  ? `•••• ${customer.phone.slice(-4)}`
                  : "Not added"
              }
            />
            <PeopleDatum label="Customer type" value={customer.type} />
            <PeopleDatum label="Contact note" value={customer.contactNote} />
            {customer.address ? (
              <PeopleDatum label="Address" value={customer.address} />
            ) : null}
            {customer.gstin ? (
              <PeopleDatum label="GSTIN" value={customer.gstin} />
            ) : null}
            <PeopleRecord
              href={`/more/customers/${id}/account?return=${encodeURIComponent(back)}`}
              title="Transactions"
              detail="Invoices, receipts, returns and credits"
            />
            <PeopleRecord
              href={`/more/customers/${id}/account?return=${encodeURIComponent(back)}#refunds`}
              title="Customer account"
              detail="Balance, spendable credit and recorded refunds"
            />
          </>
        ) : null}
      </div>
      {editing && customer ? (
        <CustomerEditor
          key={`${entity}:${id}`}
          entity={entity}
          customer={customer}
          onClose={() => setEditing(false)}
          onSaved={(contact) => {
            setCustomer(contact);
            setEditing(false);
          }}
        />
      ) : null}
    </section>
  );
}
export function PeopleDatum({
  label,
  value,
}: {
  label: string;
  value?: string;
}) {
  return (
    <div className="wf-people-datum">
      <span>{label}</span>
      <p>{value || "Not added"}</p>
    </div>
  );
}
export function PeopleRecord({
  href,
  title,
  detail,
}: {
  href: string;
  title: string;
  detail: string;
}) {
  return (
    <Link className="wf-people-record" href={href}>
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <img
        src="/approved/icons/people-chevron.svg"
        width="20"
        height="20"
        alt=""
      />
    </Link>
  );
}
