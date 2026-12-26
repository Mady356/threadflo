"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import {
  customerFields,
  customerUUID as UUID,
  type CustomerContact,
  type CustomerFields,
} from "@/lib/threadflo/customer-master";
import { gstStates } from "@/lib/tax/states";
import { FullScreenTask } from "./FullScreenTask";
import { ProductionFlow } from "./production/ProductionFlow";
import { Button, EditableField, PeopleIdentity, Sheet, TaskHeader } from "./ui";
import "./more.css";

export const emptyCustomer: CustomerFields = {
  name: "",
  phone: "",
  type: "Retail",
  contactNote: "",
  address: "",
  gstin: "",
  state: "",
};
export function CustomerIdentity({
  customer,
  directory = false,
  reference,
}: {
  customer: Pick<CustomerContact, "name" | "code" | "type"> & {
    phone?: string;
  };
  directory?: boolean;
  reference?: string;
}) {
  const detail =
    reference ??
    [
      customer.code,
      directory && customer.phone
        ? "•••• " + customer.phone.slice(-4)
        : customer.type,
    ]
      .filter(Boolean)
      .join(" · ");
  return <PeopleIdentity name={customer.name} detail={detail} />;
}
export function CustomerContactFields({
  value,
  onChange,
  disabled,
  editing = false,
  maskPhone = false,
  matches = [],
}: {
  value: CustomerFields;
  onChange: (fields: CustomerFields) => void;
  disabled: boolean;
  editing?: boolean;
  maskPhone?: boolean;
  matches?: CustomerContact[];
}) {
  const [phoneFocused, setPhoneFocused] = useState(false);
  const change = (key: keyof CustomerFields, next: string) =>
    onChange({ ...value, [key]: next });
  const address = (
    <EditableField label="Address (optional)">
      <input
        maxLength={1000}
        autoComplete="street-address"
        placeholder="Not added"
        value={value.address || ""}
        onChange={(e) => change("address", e.target.value)}
      />
    </EditableField>
  );
  return (
    <fieldset disabled={disabled}>
      <EditableField label="Name">
        <input
          autoComplete="name"
          maxLength={150}
          value={value.name}
          onChange={(e) => change("name", e.target.value)}
        />
      </EditableField>
      <EditableField label="Phone (optional)">
        <input
          type="tel"
          autoComplete="tel"
          value={maskPhone && !phoneFocused && value.phone ? "•••• " + value.phone.slice(-4) : value.phone || ""}
          onFocus={() => setPhoneFocused(true)}
          onBlur={() => setPhoneFocused(false)}
          onChange={(e) => change("phone", e.target.value)}
        />
      </EditableField>
      {matches.length ? (
        <div className="more-customer-phone-match">
          <p className="more-inline-validation">
            {matches.length === 1
              ? `This number matches ${matches[0].name}.`
              : "This number matches existing customers."}
          </p>
          {matches.map((match) => (
            <Link
              className="more-menu-row more-customer-match-link"
              href={`/more/customers/${match.id}`}
              key={match.id}
            >
              <span>
                <strong>View {match.name}</strong>
                <small>
                  {match.code} · •••• {match.phone.slice(-4)}
                </small>
              </span>
              <span aria-hidden="true">›</span>
            </Link>
          ))}
        </div>
      ) : (
        <>
          <EditableField label="Customer type">
            <select
              aria-label="Customer type"
              value={value.type}
              onChange={(e) => change("type", e.target.value)}
            >
              <option>Retail</option>
              <option>Wholesale</option>
            </select>
          </EditableField>
          {editing ? (
            <EditableField label="Contact note (optional)">
              <input
                maxLength={500}
                placeholder="Add a note"
                value={value.contactNote || ""}
                onChange={(e) => change("contactNote", e.target.value)}
              />
            </EditableField>
          ) : (
            address
          )}
          <details className="wf-customer-tax">
            <summary>
              <span>
                {editing ? "Address & tax details" : "Tax details (optional)"}
              </span>
              {!editing && <small>GSTIN and billing state</small>}
            </summary>
            {editing ? address : null}
            <EditableField label="GSTIN (optional)">
              <input
                maxLength={15}
                placeholder="Add GSTIN"
                autoCapitalize="characters"
                value={value.gstin || ""}
                onChange={(e) => change("gstin", e.target.value.toUpperCase())}
              />
            </EditableField>
            <EditableField label="Billing state (optional)">
              <select
                aria-label="State (optional)"
                value={value.state || ""}
                onChange={(e) => change("state", e.target.value)}
              >
                <option value="">Not added</option>
                {Object.entries(gstStates).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </EditableField>
          </details>
        </>
      )}
    </fieldset>
  );
}
type Save = {
  entity: string;
  id: string;
  doc: CustomerFields;
  operation: string;
  revision: number;
};
export function CustomerEditor({
  entity,
  customer,
  initial,
  onClose,
  onSaved,
  appearance = "directory",
  recentlyCreated = false,
}: {
  entity: string;
  customer?: CustomerContact;
  initial?: Partial<CustomerFields>;
  recentlyCreated?: boolean;
  onClose: () => void;
  onSaved: (contact: CustomerContact) => void;
  appearance?: "directory" | "sales-contact" | "checkout";
}) {
  const [editingPhone, setEditingPhone] = useState(false);
  const auth = useAuth(),
    cache = `threadflo:customer-editor:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${customer?.id || "new"}`,
    lock = useRef(false),
    scope = useRef(cache);
  const formRoot = useRef<HTMLDivElement>(null),
    [matches, setMatches] = useState<CustomerContact[]>([]);
  scope.current = cache;
  const [value, setValue] = useState<CustomerFields>(() => ({
      ...emptyCustomer,
      ...initial,
      ...customer,
    })),
    [pending, setPending] = useState<Save | null>(null),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setReady(false);
    setPending(null);
    setError("");
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (saved) {
        if (
          saved.entity !== entity ||
          !UUID.test(saved.id || "") ||
          !UUID.test(saved.operation || "") ||
          !saved.doc ||
          (customer && saved.id !== customer.id)
        )
          throw Error("Invalid recovery");
        customerFields(saved.doc);
        setValue(saved.doc);
        setPending(saved);
      }
      setReady(true);
    } catch {
      setError(
        "Customer recovery storage unavailable. Nothing can be submitted until the retained request is recovered.",
      );
    }
  }, [cache, customer, entity]);
  useEffect(() => {
    setMatches([]);
    const phone = value.phone.replace(/[^0-9]/g, "").slice(-10);
    if (customer || pending || phone.length !== 10) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch(
        `/api/workspace/customers?${new URLSearchParams({ entity, q: phone })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok)
            throw Error(body.error || "Customer lookup unavailable");
          return body.customers as CustomerContact[];
        })
        .then((rows) => {
          if (!controller.signal.aborted)
            setMatches(
              rows.filter(
                (row) => row.phone?.replace(/[^0-9]/g, "").slice(-10) === phone,
              ),
            );
        })
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value.phone, entity, customer, pending]);
  async function save() {
    if (lock.current || !ready || !UUID.test(entity)) return;
    const expectedScope = cache;
    let request = pending;
    try {
      if (!request)
        request = {
          entity,
          id: customer?.id || crypto.randomUUID(),
          doc: customerFields(value),
          revision: customer?.revision || 0,
          operation: crypto.randomUUID(),
        };
      localStorage.setItem(cache, JSON.stringify(request));
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError("");
    try {
      const response = await fetch(
          customer ? "/api/sales/customer-profile" : "/api/workspace/customers",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              customer
                ? { ...request, customer: request.id, action: "edit" }
                : request,
            ),
          },
        ),
        body = await response.json();
      if (scope.current !== expectedScope) return;
      if (!response.ok) {
        // Permission/validation on a later retry does not prove a previous
        // ambiguous write was absent. Retain its identity until it can replay.
        if ([400, 403, 404, 409].includes(response.status) && !pending) {
          localStorage.removeItem(cache);
          setPending(null);
        }
        throw Error(body.error || "Customer save not confirmed.");
      }
      if (
        body.customer?.id !== request.id ||
        !Number.isSafeInteger(body.customer?.revision)
      )
        throw Error(
          "Customer acknowledgement incomplete. Check the original save.",
        );
      localStorage.removeItem(cache);
      setPending(null);
      onSaved(body.customer);
    } catch (reason) {
      if (scope.current === expectedScope) setError((reason as Error).message);
    } finally {
      lock.current = false;
      if (scope.current === expectedScope) setBusy(false);
    }
  }
  if (appearance==="checkout" && !customer) return <FullScreenTask title="New customer" node="2956:28606" className="checkout-native-task" locked={busy} onBack={onClose} footer={<>
    <Button variant="primary" disabled={!ready||busy||!UUID.test(entity)||!value.name.trim()} onClick={()=>void save()}>{busy?"Saving…":pending?"Check original customer save":"Save customer"}</Button>
    <Button disabled={busy} onClick={onClose}>Cancel</Button></>}>
    <fieldset disabled={!ready||busy||Boolean(pending)}>
      <EditableField label="Name"><input autoComplete="name" maxLength={150} value={value.name} onChange={e=>setValue({...value,name:e.target.value})}/></EditableField>
      <EditableField label="Phone (optional)"><input type="tel" autoComplete="tel" value={!editingPhone && value.phone.replace(/\D/g,"").length >= 7 ? "•••• " + value.phone.slice(-4) : value.phone}
        onFocus={()=>setEditingPhone(true)} onBlur={()=>setEditingPhone(false)} onChange={e=>setValue({...value,phone:e.target.value})}/></EditableField>
    </fieldset>
    {matches.length > 0 && !pending && <div className="more-customer-phone-match">
      <p>This phone matches an existing customer.</p>
      {matches.map(match => <Button key={match.id} disabled={busy} onClick={()=>onSaved(match)}>Use {match.name} · {match.phone.slice(-4)}</Button>)}
    </div>}
    <p className="production-caption">For a retail sale you can also leave it as Walk-in.</p>
    {error && <p role="alert">{error}</p>}{pending && <p role="status">Save not confirmed. Check the retained request before creating another customer.</p>}
  </FullScreenTask>;
  if (appearance === "sales-contact" && !customer)
    return (
      <div
        className="sales-v2-customer-sheet sales-v2-customer-create"
        data-figma-node="2455:8127"
      >
        <Sheet
          title="Add customer"
          onClose={onClose}
          paused={busy}
          initialFocus="container"
          closeIcon="customer-close"
        >
          <fieldset disabled={!ready || busy || Boolean(pending)}>
            <label>
              <span>Name</span>
              <input
                autoComplete="name"
                maxLength={150}
                value={value.name}
                onChange={(e) => setValue({ ...value, name: e.target.value })}
              />
            </label>
            <label>
              <span>Phone</span>
              <input
                aria-label="Phone (optional)"
                type="tel"
                autoComplete="tel"
                value={value.phone}
                onChange={(e) => setValue({ ...value, phone: e.target.value })}
              />
            </label>
          </fieldset>
          {error ? <p role="alert">{error}</p> : null}
          {pending ? (
            <p role="status">
              Save not confirmed. Check the retained request before creating
              another customer.
            </p>
          ) : null}
          <Button
            variant="primary"
            disabled={
              !ready || busy || !UUID.test(entity) || !value.name.trim()
            }
            onClick={() => void save()}
          >
            {busy
              ? "Saving…"
              : pending
                ? "Check original customer save"
                : "Save customer"}
          </Button>
        </Sheet>
      </div>
    );
  return (
    <ProductionFlow
      label={customer ? "Edit customer" : "New customer"}
      onClose={onClose}
      locked={busy}
      className="more-person-editor"
    >
      <TaskHeader
        title={customer ? "Edit customer" : "New customer"}
        onBack={onClose}
        backLabel="Back from customer form"
        disabled={busy}
      />
      <div
        ref={formRoot}
        className="wf-master-body wf-master-form wf-people-form"
        data-figma-node={customer ? "2965:35497" : "2965:34599"}
      >
        {customer ? <CustomerIdentity customer={customer} /> : null}
        {matches.length ? (
          <div role="status" className="more-match-notice">
            <strong>Matching customer found</strong>
            <small>
              {matches.length === 1
                ? `${matches[0].name} uses this phone number.`
                : "This phone number matches existing customers."}
            </small>
          </div>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        {pending ? (
          <p role="status">
            Save not yet confirmed. Your original request is retained; check it
            before changing details.
          </p>
        ) : null}
        <CustomerContactFields
          value={value}
          onChange={setValue}
          disabled={!ready || busy || Boolean(pending)}
          editing={Boolean(customer)}
          maskPhone={Boolean(customer) && !recentlyCreated}
          matches={matches}
        />
      </div>
      <footer className="wf-action-bar wf-people-footer">
        <Button
          variant="primary"
          disabled={
            !ready ||
            busy ||
            !UUID.test(entity) ||
            (!matches.length && !value.name.trim())
          }
          onClick={() =>
            matches.length
              ? formRoot.current
                  ?.querySelector<HTMLInputElement>('input[type="tel"]')
                  ?.focus()
              : void save()
          }
        >
          {matches.length
            ? "Change phone number"
            : busy
              ? "Saving…"
              : pending
                ? "Check original customer save"
                : customer
                  ? "Save changes"
                  : "Save customer"}
        </Button>
      </footer>
    </ProductionFlow>
  );
}
