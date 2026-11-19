"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import type { ExternalParty } from "@/lib/os-types";
import { gstStates } from "@/lib/tax/states";
import { Button } from "./ui";
import { ProductionFlow } from "./production/ProductionFlow";
type Form = {
  id: string;
  entity: string;
  expected: string;
  name: string;
  phone: string;
  type: string;
  state: string;
  gstin: string;
  location: string;
  note: string;
  customerType: string;
  workerType: string;
  workTypes: string[];
};
export function ContactEditor({
  party,
  kind,
  onClose,
}: {
  party?: ExternalParty;
  kind: string;
  onClose: () => void;
}) {
  const s = useOSStore(),
    auth = useAuth(),
    entity = s.activeEntityId,
    cache = `threadflo:contact-save:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${party?.id || kind + ":new"}`;
  const [form, setForm] = useState<Form>({
      id: party?.id || crypto.randomUUID(),
      entity,
      expected: "",
      name: party?.name || "",
      phone: party?.phone || "",
      type:
        party?.party_type ||
        (kind === "suppliers"
          ? "supplier"
          : kind === "customers"
            ? "customer"
            : "karigar"),
      state: String(party?.metadata?.stateCode || ""),
      gstin: party?.gstin || "",
      location: party?.location || "",
      note: party?.notes || "",
      customerType: String(party?.metadata?.customerType || "Retail"),
      workerType: String(party?.metadata?.workerType || "Individual"),
      workTypes: Array.isArray(party?.metadata?.workTypes)
        ? (party.metadata.workTypes as string[])
        : [],
    }),
    [pending, setPending] = useState<Form | null>(null),
    [ready, setReady] = useState(!party),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    lock = useRef(false);
  useEffect(() => {
    let live = true;
    try {
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained?.entity === entity) {
        setForm(retained);
        setPending(retained);
        setReady(true);
        return;
      }
    } catch {
      setError("Contact recovery storage unavailable.");
    }
    if (party)
      void fetch(
        `/api/workspace/contacts?${new URLSearchParams({ entity, id: party.id })}`,
        { cache: "no-store" },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw Error(body.error || "Contact unavailable");
          if (live) {
            setForm((form) => ({
              ...form,
              expected: body.updated_at,
              name: body.name,
              phone: body.phone || "",
              gstin: body.gstin || "",
              location: body.location || "",
              note: body.notes || "",
              state: String(body.metadata?.stateCode || ""),
              customerType: body.metadata?.customerType || "Retail",
              workerType: body.metadata?.workerType || "Individual",
              workTypes: body.metadata?.workTypes || [],
            }));
            setReady(true);
          }
        })
        .catch((reason) => {
          if (live) setError(reason.message);
        });
    return () => {
      live = false;
    };
  }, [cache, entity, party]);
  function patch(value: Partial<Form>) {
    setForm((old) => ({ ...old, ...value }));
  }
  async function save() {
    if (lock.current || !ready) return;
    const request = pending || form;
    try {
      localStorage.setItem(cache, JSON.stringify(request));
    } catch {
      setError("Could not retain the save identity. Nothing submitted.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError("");
    try {
      const response = await fetch("/api/workspace/contacts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if ([400, 403, 404, 409].includes(response.status)) {
          setPending(null);
          localStorage.removeItem(cache);
        }
        throw Error(body.error || "Save not confirmed");
      }
      localStorage.removeItem(cache);
      s.retryOperationalLoad();
      onClose();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const supplier = kind === "suppliers",
    worker = kind === "karigars",
    label = supplier ? "supplier" : worker ? "worker" : "customer";
  return (
    <ProductionFlow
      label={`${party ? "Edit" : "New"} ${label}`}
      locked={busy}
      onClose={onClose}
    >
      <header className="wf-task-header">
        <button
          disabled={busy}
          aria-label="Back from contact editor"
          onClick={onClose}
        >
          <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
        </button>
        <h1>
          {party ? "Edit" : "New"} {label}
        </h1>
      </header>
      <div className="wf-master-body wf-master-form">
        <fieldset disabled={busy || Boolean(pending) || !ready}>
          <label>
            {supplier ? "Business name *" : "Name"}
            <input
              maxLength={150}
              value={form.name}
              onChange={(event) => patch({ name: event.target.value })}
            />
          </label>
          <label>
            Phone (optional)
            <input
              type="tel"
              maxLength={40}
              value={form.phone}
              onChange={(event) => patch({ phone: event.target.value })}
            />
          </label>
          {supplier ? (
            <>
              <label>
                State
                <select
                  value={form.state}
                  onChange={(event) => patch({ state: event.target.value })}
                >
                  <option value="">Not added</option>
                  {Object.entries(gstStates).map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                GSTIN (optional)
                <input
                  maxLength={15}
                  value={form.gstin}
                  onChange={(event) =>
                    patch({ gstin: event.target.value.toUpperCase() })
                  }
                />
              </label>
              <small>
                GST registration ·{" "}
                {form.gstin ? "Registered · not verified" : "Unregistered"}
              </small>
            </>
          ) : worker ? (
            <>
              <label>
                Type
                <select
                  value={form.workerType}
                  onChange={(event) =>
                    patch({ workerType: event.target.value })
                  }
                >
                  <option>Individual</option>
                  <option>Workshop</option>
                </select>
              </label>
              <label>
                Work types (separate with commas)
                <input
                  value={form.workTypes.join(",")}
                  onChange={(event) =>
                    patch({ workTypes: event.target.value.split(",") })
                  }
                />
              </label>
            </>
          ) : (
            <label>
              Customer type
              <select
                value={form.customerType}
                onChange={(event) =>
                  patch({ customerType: event.target.value })
                }
              >
                <option>Retail</option>
                <option>Wholesale</option>
              </select>
            </label>
          )}
          <label>
            Address (optional)
            <input
              maxLength={500}
              value={form.location}
              onChange={(event) => patch({ location: event.target.value })}
            />
          </label>
          <label>
            Contact note (optional)
            <input
              maxLength={2000}
              value={form.note}
              onChange={(event) => patch({ note: event.target.value })}
            />
          </label>
        </fieldset>
        {error ? <p role="alert">{error}</p> : null}
        {pending ? (
          <p role="status">
            Save status not confirmed. Check the original request before
            editing.
          </p>
        ) : null}
      </div>
      <footer className="wf-action-bar">
        <Button
          variant="primary"
          disabled={!ready || busy || !form.name.trim()}
          onClick={() => void save()}
        >
          {busy
            ? "Saving…"
            : pending
              ? "Check / retry original save"
              : party
                ? "Save changes"
                : `Save ${label}`}
        </Button>
      </footer>
    </ProductionFlow>
  );
}
