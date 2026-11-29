"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import type { CustomerContact } from "@/lib/threadflo/customer-master";
import {
  readCustomerAccount,
  type CustomerAccount,
} from "@/lib/threadflo/sales-customer-account";
import { readLinkedReturnAccount } from "@/lib/threadflo/sales-settled-return-account";
import { gstStates } from "@/lib/tax/states";
import { CustomerEditor, CustomerIdentity } from "./CustomerEditor";
import {
  Button,
  DirectoryRecord,
  IconButton,
  NewAction,
  SearchInput,
  TaskHeader,
  money,
} from "./ui";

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
    [query, setQuery] = useState(params.get("q") || "");
  useEffect(() => {
    setQuery(params.get("q") || "");
  }, [params]);
  function changeQuery(value: string) {
    setQuery(value);
    setRows([]);
    setNext(null);
    setOffset(0);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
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
      data-figma-node="2965:34548"
    >
      <TaskHeader
        title="Customers"
        back="/more"
        backLabel="Back to More"
        directory
        action={
          <NewAction disabled={!entity} onClick={() => setAdding(true)} />
        }
      />
      <div className="wf-master-body">
        <div className="more-contact-search">
          <SearchInput
            label="Search customers"
            maxLength={150}
            iconSrc="/approved/icons/people-search.svg"
            value={query}
            onChange={changeQuery}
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
        <div className="tf-directory-list">
          {rows.map((customer) => (
            <DirectoryRecord
              key={customer.id}
              name={customer.name}
              detail={[
                customer.code,
                customer.phone
                  ? `•••• ${customer.phone.slice(-4)}`
                  : customer.type,
              ]
                .filter(Boolean)
                .join(" · ")}
              href={`/more/customers/${customer.id}?return=${encodeURIComponent(returnPath)}`}
            />
          ))}
        </div>
        {next !== null ? (
          <Button disabled={loading} onClick={() => setOffset(next)}>
            Load more customers
          </Button>
        ) : null}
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
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [returnReference, setReturnReference] = useState("");
  const [customer, setCustomer] = useState<CustomerContact | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState(false),
    [created, setCreated] = useState(false),
    [justEdited, setJustEdited] = useState(false);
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
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setAccount(null);
    setReturnReference("");
    void fetch(
      `/api/workspace/party-account?${new URLSearchParams({ entity, party: id, kind: "customer" })}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        if (!response.ok) return;
        const current = readCustomerAccount(await response.json(), id, 0);
        const linked = await readLinkedReturnAccount(current, entity, controller.signal).catch(() => null);
        if (!controller.signal.aborted) {
          setAccount(current);
          setReturnReference(linked?.document.reference || "");
        }
      })
      .catch(() => {
        /* The account link retains its own retry and full paginated history. */
      });
    return () => controller.abort();
  }, [entity, id]);
  const invoice = account?.entries.find((entry) => entry.kind === "invoice");
  const returned = account?.entries.find((entry) => entry.kind === "return");
  const history = [
    invoice && "Invoice " + invoice.reference,
    returned && (returnReference ? "Return " + returnReference : "Return recorded"),
  ]
    .filter(Boolean)
    .join(" · ");
  const refund = account?.summary.refundDue;
  const accountCaption =
    refund && refund > 0
      ? [money(refund) + " refund payable", returnReference]
          .filter(Boolean)
          .join(" · ")
      : "Balance, spendable credit and recorded refunds";
  const inactiveAccount = account && account.next === null && account.entries.length === 0 &&
    Object.values(account.summary).every(value => value === 0);
  const compactProfile = Boolean(inactiveAccount || (created && !account));
  const billing = customer && <>
    {customer.state && <PeopleDatum label="Billing state" value={gstStates[customer.state] || customer.state} />}
    {(customer.gstin || customer.type === "Wholesale") && <PeopleDatum label="GSTIN" value={customer.gstin} />}
    {(customer.address || customer.type === "Wholesale") && <PeopleDatum label={customer.type === "Wholesale" ? "Shipping address" : "Address"} value={customer.address} />}
  </>;
  const activity = <>
    <PeopleRecord href={`/more/customers/${id}/account?view=transactions&return=${encodeURIComponent(back)}`}
      title="Transactions" detail={history || "Invoices, receipts, returns and credits"} />
    <PeopleRecord href={`/more/customers/${id}/account?return=${encodeURIComponent(back)}#refunds`}
      title={refund && refund > 0 && justEdited ? "Refund payable" : "Customer account"}
      detail={accountCaption} />
  </>;
  return (
    <section
      className="wf-master-screen wf-people"
      data-figma-node="2965:34560"
    >
      <TaskHeader
        title="Customer details"
        back={back}
        backLabel="Back to Customers"
        action={
          customer && (
            <Button
              className="more-customer-edit"
              onClick={() => setEditing(true)}
            >
              Edit
            </Button>
          )
        }
      />
      <div className="wf-master-body wf-people-detail more-customer-detail">
        {created && !justEdited && customer ? (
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
            {customer.type === "Wholesale" && (
              <PeopleDatum label="Customer type" value={customer.type} />
            )}
            <PeopleDatum
              label="Phone"
              value={
                customer.phone
                  ? `•••• ${customer.phone.slice(-4)}`
                  : "Not added"
              }
            />
            {!created && customer.type !== "Wholesale" &&
              (customer.contactNote || !invoice) && (
                <PeopleDatum label="Customer type" value={customer.type} />
              )}
            {customer.contactNote && (
              <PeopleDatum label="Contact note" value={customer.contactNote} />
            )}
            {customer.type === "Wholesale" && billing}
            {compactProfile ? <details className="more-customer-extra">
              <summary>More customer details</summary>
              {customer.type !== "Wholesale" && billing}
              {activity}
            </details> : <>
              {customer.type !== "Wholesale" && billing}
              {activity}
            </>}
          </>
        ) : null}
      </div>
      {editing && customer ? (
        <CustomerEditor
          key={`${entity}:${id}`}
          entity={entity}
          customer={customer}
          recentlyCreated={created}
          onClose={() => setEditing(false)}
          onSaved={(contact) => {
            setCustomer(contact);
            setJustEdited(true);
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
