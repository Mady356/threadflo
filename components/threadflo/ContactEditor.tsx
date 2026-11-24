"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { ExternalParty } from "@/lib/os-types";
import { gstStates } from "@/lib/tax/states";
import { contactGstStatus, validateContactGst, type ContactGstStatus } from "@/lib/threadflo/contact-gst";
import { Button } from "./ui";
import { ProductionFlow } from "./production/ProductionFlow";
type Form = {
  id: string;
  operationId: string;
  entity: string;
  expected: string;
  name: string;
  phone: string;
  type: string;
  state: string;
  gstin: string;
  gstStatus: ContactGstStatus;
  duplicateIds?: string[];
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
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || s.activeEntityId,
    cache = `threadflo:contact-save:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${party?.id || kind + ":new"}`;
  const [form, setForm] = useState<Form>({
      id: party?.id || crypto.randomUUID(),
      operationId: crypto.randomUUID(),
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
      gstStatus: contactGstStatus(party?.metadata),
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
    [duplicates, setDuplicates] = useState<{id:string;name:string;phone:string|null;supplier_code:string|null}[]>([]),
    [duplicatesReviewed, setDuplicatesReviewed] = useState(false),
    [duplicateBusy, setDuplicateBusy] = useState(false),
    lock = useRef(false);
  useEffect(() => {
    let live = true;
    try {
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained?.entity === entity) {
        setForm({...retained,gstStatus:retained.gstStatus || "Not set"});
        setPending({...retained,gstStatus:retained.gstStatus || "Not set"});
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
              gstStatus: contactGstStatus(body.metadata),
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
    if ((value.name !== undefined && value.name !== form.name) || (value.phone !== undefined && value.phone !== form.phone) || (value.gstin !== undefined && value.gstin !== form.gstin)) { setDuplicates([]); setDuplicatesReviewed(false); }
  }
  async function save() {
    if (lock.current || !ready) return;
    if (!pending) {
      const issue = validateContactGst(form.gstStatus, form.gstStatus === "Not set" ? form.gstin : form.gstin.trim().toUpperCase(), form.state, party?.gstin || "");
      if (issue) { setError(issue); return; }
      if (!party && !duplicatesReviewed) {
        setDuplicateBusy(true); setError(""); lock.current=true;
        try {
          const response=await fetch(`/api/workspace/contacts?${new URLSearchParams({entity,duplicates:'1',name:form.name,phone:form.phone,gstin:form.gstin,type:form.type})}`,{cache:'no-store'});
          const body=await response.json();if(!response.ok)throw Error(body.error||'Duplicate check unavailable.');
          if(body.candidates?.length){setDuplicates(body.candidates);return;}
        } catch(reason) { setError((reason as Error).message);return; }
        finally { setDuplicateBusy(false);lock.current=false; }
      }
    }
    const request = pending || {...form,duplicateIds:duplicatesReviewed?duplicates.map(row=>row.id):[]};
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
        if (body.candidates) { setDuplicates(body.candidates);setDuplicatesReviewed(false); }
        if ([400, 404, 409].includes(response.status)) {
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
        <fieldset disabled={busy || duplicateBusy || Boolean(pending) || !ready}>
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
              <label>GST status<select aria-label="GST status" value={form.gstStatus} onChange={event=>patch({gstStatus:event.target.value as ContactGstStatus,gstin:''})}><option>Not set</option><option>Registered</option><option>Unregistered</option></select></label>
              {form.gstStatus === 'Registered' ? <label>
                GSTIN *
                <input
                  maxLength={15}
                  value={form.gstin}
                  onChange={(event) =>
                    patch({ gstin: event.target.value.toUpperCase() })
                  }
                />
              </label> : null}
              <small>GST registration · {form.gstStatus}{form.gstStatus==='Registered'?' · Not verified':''}</small>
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
        {duplicates.length&&!pending?<section aria-label="Possible duplicate contacts"><h2>Review similar contacts</h2><p>These records already exist. Check their identities before creating another contact.</p>{duplicates.map(row=><a className="wf-people-record" key={row.id} href={`/more/parties/${row.id}`}><span><strong>{row.name}</strong><small>{[row.phone,row.supplier_code].filter(Boolean).join(' · ')}</small></span></a>)}<label><input type="checkbox" checked={duplicatesReviewed} onChange={event=>setDuplicatesReviewed(event.target.checked)}/> This is a different contact</label></section>:null}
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
          disabled={!ready || busy || duplicateBusy || !form.name.trim() || Boolean(duplicates.length&&!duplicatesReviewed&&!pending)}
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
