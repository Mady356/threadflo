"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { ExternalParty } from "@/lib/os-types";
import { gstStates } from "@/lib/tax/states";
import {
  contactGstStatus,
  validateContactGst,
  type ContactGstStatus,
} from "@/lib/threadflo/contact-gst";
import {
  Button,
  EditableActionField,
  EditableField,
  IconButton,
  Sheet,
  TaskHeader,
} from "./ui";
import { ProductionFlow } from "./production/ProductionFlow";
function ContactLabel({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label>
      {label}
      {children}
    </label>
  );
}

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
  knownContacts = [],
  onClose,
  onSaved,
}: {
  party?: ExternalParty;
  kind: string;
  knownContacts?: Pick<ExternalParty,"name" | "phone">[];
  onClose: () => void;
  onSaved?: (party: ExternalParty) => void;
}) {
  const s = useOSStore(),
    auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || s.activeEntityId,
    cache = `threadflo:contact-save:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${party?.id || kind + ":new"}`;
  const [gstChoice, setGstChoice] = useState(false),
    [workChoice, setWorkChoice] = useState<string[] | null>(null),
    [nameTouched, setNameTouched] = useState(false);
  const [gstBaseline, setGstBaseline] = useState(() => ({
    status: contactGstStatus(party?.metadata),
    gstin: party?.gstin || "",
    state: String(party?.metadata?.stateCode || ""),
  }));
  const nameErrorId = useId();
  const gstHintId = useId();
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
    [duplicates, setDuplicates] = useState<
      {
        id: string;
        name: string;
        phone: string | null;
        supplier_code: string | null;
        metadata?: { stateCode?: unknown; workTypes?: unknown } | null;
      }[]
    >([]),
    [duplicatesReviewed, setDuplicatesReviewed] = useState(false),
    [duplicateBusy, setDuplicateBusy] = useState(false),
    lock = useRef(false);
  useEffect(() => {
    let live = true;
    try {
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained?.entity === entity) {
        setForm({ ...retained, gstStatus: retained.gstStatus || "Not set" });
        setPending({ ...retained, gstStatus: retained.gstStatus || "Not set" });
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
            setGstBaseline({
              status: contactGstStatus(body.metadata),
              gstin: body.gstin || "",
              state: String(body.metadata?.stateCode || ""),
            });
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
    setError("");
    setForm((old) => ({ ...old, ...value }));
    if (
      (value.name !== undefined && value.name !== form.name) ||
      (value.phone !== undefined && value.phone !== form.phone) ||
      (value.gstin !== undefined && value.gstin !== form.gstin)
    ) {
      setDuplicates([]);
      setDuplicatesReviewed(false);
    }
  }
  async function save() {
    if (lock.current || !ready) return;
    if (!pending && !form.name.trim()) {
      setNameTouched(true);
      return;
    }
    if (!pending) {
      const issue = validateContactGst(
        form.gstStatus,
        form.gstStatus === "Not set"
          ? form.gstin
          : form.gstin.trim().toUpperCase(),
        form.state,
        party?.gstin || "",
      );
      if (issue) {
        setError(issue);
        return;
      }
      if (!party && !duplicatesReviewed) {
        setDuplicateBusy(true);
        setError("");
        lock.current = true;
        try {
          const response = await fetch(
            `/api/workspace/contacts?${new URLSearchParams({ entity, duplicates: "1", name: form.name, phone: form.phone, gstin: form.gstin, type: form.type })}`,
            { cache: "no-store" },
          );
          const body = await response.json();
          if (!response.ok)
            throw Error(body.error || "Duplicate check unavailable.");
          if (body.candidates?.length) {
            setDuplicates(body.candidates);
            return;
          }
        } catch (reason) {
          setError((reason as Error).message);
          return;
        } finally {
          setDuplicateBusy(false);
          lock.current = false;
        }
      }
    }
    const request = pending || {
      ...form,
      duplicateIds: duplicatesReviewed ? duplicates.map((row) => row.id) : [],
    };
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
        if (body.candidates) {
          setDuplicates(body.candidates);
          setDuplicatesReviewed(false);
        }
        if ([400, 404, 409].includes(response.status)) {
          setPending(null);
          localStorage.removeItem(cache);
        }
        throw Error(body.error || "Save not confirmed");
      }
      if (body?.id !== request.id)
        throw Error(
          "Save acknowledgement did not match this contact. Retry the original request.",
        );
      localStorage.removeItem(cache);
      s.retryOperationalLoad();
      if (onSaved) onSaved(body as ExternalParty);
      else onClose();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const supplier = kind === "suppliers",
    worker = kind === "karigars",
    label = supplier ? "supplier" : worker ? "job worker" : "customer",
    matching = duplicates.length > 0 && !duplicatesReviewed && !pending,
    nameIssue =
      nameTouched && !form.name.trim()
        ? supplier
          ? "Enter a business name"
          : worker
            ? "Enter a worker name"
            : "Enter a name"
        : "";
  const canRetainGstin = Boolean(
    party &&
    gstBaseline.status === "Registered" &&
    !validateContactGst("Registered", gstBaseline.gstin, gstBaseline.state),
  );
  const editSupplier = supplier && Boolean(party);
  const structuredFields = supplier || worker;
  const ContactField = structuredFields ? EditableField : ContactLabel;
  const noteInput = party ? (
    <ContactField label="Contact note (optional)">
      <input
        maxLength={2000}
        placeholder={structuredFields ? "Add a note" : undefined}
        value={form.note}
        onChange={(event) => patch({ note: event.target.value })}
      />
    </ContactField>
  ) : null;
  const editorTitle = matching
    ? supplier ? "Check existing supplier" : "Existing job worker"
    : `${party ? "Edit" : "New"} ${label}`;
  const phoneDigits = form.phone.replace(/\D/g, "");
  const sameSupplier = (row: {name:string;phone?:string | null}) =>
    phoneDigits.length >= 7 && row.name.trim().toLowerCase() === form.name.trim().toLowerCase() &&
    row.phone?.replace(/\D/g,"") === phoneDigits;
  const knownSupplier = supplier && !party && knownContacts.some(sameSupplier);
  const exactSupplierMatch = supplier && duplicates.some(sameSupplier);
  const differentContact = (
    <label>
      <input
        type="checkbox"
        checked={duplicatesReviewed}
        onChange={event => setDuplicatesReviewed(event.target.checked)}
      />{" "}
      This is a different contact
    </label>
  );
  function backFromEditor() {
    if (matching) setDuplicates([]);
    else onClose();
  }
  return (
    <ProductionFlow
      label={`${party ? "Edit" : "New"} ${label}`}
      locked={busy}
      onClose={onClose}
    >
      {structuredFields ? (
        <TaskHeader title={editorTitle} onBack={backFromEditor} backLabel="Back from contact editor" disabled={busy} />
      ) : (
        <header className="wf-task-header">
          <button disabled={busy} aria-label="Back from contact editor" onClick={backFromEditor}>
            <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
          </button>
          <h1>{editorTitle}</h1>
        </header>
      )}
      <div
        className={`wf-master-body wf-master-form${structuredFields ? " more-contact-editor" : ""}${knownSupplier ? " more-known-supplier" : ""}${editSupplier ? " more-supplier-editor" : supplier ? " more-supplier-editor more-supplier-create" : worker ? " more-worker-editor" : ""}`}
      >
        <fieldset
          hidden={matching}
          disabled={busy || duplicateBusy || Boolean(pending) || !ready}
        >
          <div className="more-contact-name">
            <ContactField
              label={
                supplier ? "Business name *" : worker ? "Worker name *" : "Name"
              }
            >
              <input
                maxLength={150}
                value={form.name}
                aria-required={supplier || worker}
                aria-invalid={Boolean(nameIssue) || undefined}
                aria-describedby={nameIssue ? nameErrorId : undefined}
                onBlur={() => setNameTouched(true)}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </ContactField>
            {supplier && !party && form.name && (
              <IconButton
                icon="return-close"
                iconSrc="/approved/icons/advance-clear.svg"
                surface="inset"
                label="Clear business name"
                onClick={() => {
                  patch({ name: "" });
                  setNameTouched(true);
                }}
              />
            )}
            {nameIssue ? (
              <p id={nameErrorId} className="more-inline-validation">
                {nameIssue}
              </p>
            ) : null}
          </div>
          <ContactField label={supplier ? "Phone" : "Phone (optional)"}>
            <input
              type="tel"
              aria-label={supplier && !party ? "Phone (optional)" : undefined}
              maxLength={40}
              value={form.phone}
              onChange={(event) => patch({ phone: event.target.value })}
            />
          </ContactField>
          {supplier ? (
            <>
              <ContactField label="State">
                <select
                  aria-label="State"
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
              </ContactField>
              {noteInput}
              {editSupplier ? (
                <EditableActionField
                  label="GST registration"
                  value={form.gstStatus}
                  aria-label="GST status"
                  onClick={() => setGstChoice(true)}
                />
              ) : knownSupplier || (nameIssue && !form.name.trim()) ? (
                <button
                  className="tf-review-value more-gst-validation-row"
                  type="button"
                  aria-label="GST status"
                  onClick={() => setGstChoice(true)}
                >
                  <span>{knownSupplier ? "GST registration" : "GST registration (optional)"}</span>
                  <span>{form.gstStatus}</span>
                </button>
              ) : (
                <button
                  className="more-menu-row more-gst-choice"
                  type="button"
                  aria-label="GST status"
                  onClick={() => setGstChoice(true)}
                >
                  <span>
                    <strong>GST registration (optional)</strong>
                    <small>{form.gstStatus}</small>
                  </span>
                  <img src="/approved/icons/filter-chevron.svg" width="16" height="16" alt="" />
                </button>
              )}
              {form.gstStatus === "Registered" ? (
                <div className="more-gstin-field">
                  <ContactField
                    label={
                      canRetainGstin ? "Replace GSTIN (optional)" : "GSTIN *"
                    }
                  >
                    <input
                      maxLength={15}
                      aria-describedby={gstHintId}
                      placeholder={
                        canRetainGstin
                          ? "Leave existing GSTIN unchanged"
                          : undefined
                      }
                      value={
                        canRetainGstin && form.gstin === gstBaseline.gstin
                          ? ""
                          : form.gstin
                      }
                      onChange={(event) => {
                        const next = event.target.value.toUpperCase();
                        patch({
                          gstin:
                            canRetainGstin && !next.trim()
                              ? gstBaseline.gstin
                              : next,
                        });
                      }}
                    />
                  </ContactField>
                  <small id={gstHintId}>
                    {canRetainGstin ? "Current GSTIN: " + gstBaseline.gstin + " · " : ""}
                    {form.gstin ? "Not verified" : "Enter the supplier’s registered GSTIN"}
                  </small>
                </div>
              ) : null}
            </>
          ) : worker ? (
            <>
              <EditableField label="Type">
                <select
                  aria-label="Type"
                  value={form.workerType}
                  onChange={(event) => patch({ workerType: event.target.value })}
                >
                  <option>Individual</option>
                  <option>Workshop</option>
                </select>
              </EditableField>
              <EditableActionField
                label="Work types"
                value={form.workTypes.join(", ") || "Select work types"}
                aria-label="Work types"
                onClick={() => setWorkChoice([...form.workTypes])}
              />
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
          {!supplier ? noteInput : null}
        </fieldset>
        {error ? <p role="alert">{error}</p> : null}
        {matching ? (
          <section
            aria-label="Possible duplicate contacts"
            className="more-contact-match"
          >
            {supplier ? (
              <details className="more-match-notice more-match-options">
                <summary aria-label="Review supplier match and other options">
                  <strong>A matching supplier was found</strong>
                  <small>{exactSupplierMatch ? "This name and phone match an existing supplier." : "Review similar contacts before creating another record."}</small>
                </summary>
                {differentContact}
              </details>
            ) : (
              <div className="more-match-notice">
                <strong>A matching worker was found</strong>
                <small>Review similar contacts before creating another record.</small>
              </div>
            )}
            {duplicates.map((row) => {
              const state =
                  typeof row.metadata?.stateCode === "string"
                    ? gstStates[row.metadata.stateCode]
                    : undefined,
                workTypes = Array.isArray(row.metadata?.workTypes)
                  ? row.metadata.workTypes.filter(
                      (type): type is string =>
                        typeof type === "string" && Boolean(type.trim()),
                    )
                  : [];
              return (
                <div key={row.id}>
                  <div className="more-identity">
                    <span className="wf-initials">
                      {row.name
                        .split(/\s+/)
                        .map((part) => part[0])
                        .slice(0, 2)
                        .join("")}
                    </span>
                    <span>
                      <h2>{row.name}</h2>
                      <small>{row.supplier_code || "Code not set"}</small>
                    </span>
                  </div>
                  <div className="more-fact">
                    <span>Phone</span>
                    <strong>
                      {row.phone ? `•••• ${row.phone.slice(-4)}` : "Not added"}
                    </strong>
                  </div>
                  {supplier && state ? (
                    <div className="more-fact">
                      <span>State</span>
                      <strong>{state}</strong>
                    </div>
                  ) : null}
                  {worker && workTypes.length ? (
                    <div className="more-fact">
                      <span>Work types</span>
                      <strong>{workTypes.join(", ")}</strong>
                    </div>
                  ) : null}
                  {duplicates.length > 1 ? (
                    <a
                      className="more-menu-row"
                      href={`/more/parties/${row.id}`}
                    >
                      Open {row.name} ›
                    </a>
                  ) : null}
                </div>
              );
            })}
            {!supplier && (
              <details className="more-contact-extra">
                <summary>Creating a different contact?</summary>
                {differentContact}
              </details>
            )}
          </section>
        ) : null}
        {pending && !busy ? (
          <p role="status">
            Save status not confirmed. Check the original request before
            editing.
          </p>
        ) : null}
      </div>
      <footer className="wf-action-bar more-contact-footer">
        {matching && duplicates.length === 1 ? (
          <a
            className="tf-button tf-primary"
            href={`/more/parties/${duplicates[0].id}`}
          >
            Open {supplier ? "supplier" : "worker"}
          </a>
        ) : (
          <Button
            variant="primary"
            disabled={
              !ready ||
              busy ||
              duplicateBusy ||
              !form.name.trim() ||
              Boolean(duplicates.length && !duplicatesReviewed && !pending)
            }
            onClick={() => void save()}
          >
            {busy
              ? "Saving…"
              : pending
                ? "Check / retry original save"
                : party
                  ? "Save changes"
                  : `Save ${worker ? "worker" : label}`}
          </Button>
        )}
      </footer>
      {gstChoice ? (
        <Sheet title="GST registration" className="supplier-gst-sheet" onClose={() => setGstChoice(false)}
          headerAction={<button type="button" className="supplier-gst-close" aria-label="Close" onClick={() => setGstChoice(false)}>×</button>}>
          <div className="more-contact-choice-sheet more-gst-options">
            <p className="more-caption">
              Select the supplier’s known tax status
            </p>
            {(["Not set", "Registered", "Unregistered"] as const).map(
              (status) => (
                <button
                  className="more-menu-row"
                  type="button"
                  key={status}
                  aria-pressed={form.gstStatus === status}
                  onClick={() => {
                    patch({
                      gstStatus: status,
                      gstin:
                        status === "Registered" && canRetainGstin
                          ? gstBaseline.gstin
                          : "",
                    });
                    setGstChoice(false);
                  }}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="12" r="10.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                    {form.gstStatus === status && <circle cx="12" cy="12" r="11" fill="currentColor" />}
                  </svg>
                  <span>
                    <strong>{status}</strong>
                    <small>
                      {status === "Not set"
                        ? "No status provided"
                        : status === "Registered"
                          ? "GSTIN required"
                          : "No GSTIN"}
                    </small>
                  </span>
                </button>
              ),
            )}
          </div>
        </Sheet>
      ) : null}
      {workChoice ? (
        <Sheet title="Work types" onClose={() => setWorkChoice(null)}>
          <div className="more-contact-choice-sheet more-work-type-sheet">
            <p className="more-caption">Choose all that apply</p>
            {Array.from(
              new Set([
                "Stitching",
                "Finishing",
                "Embroidery",
                "Tasselling",
                ...form.workTypes,
              ]),
            ).map((type) => (
              <label className="more-work-type" key={type}>
                <input
                  type="checkbox"
                  checked={workChoice.includes(type)}
                  onChange={(event) =>
                    setWorkChoice((old) =>
                      event.target.checked
                        ? [...(old || []), type]
                        : (old || []).filter((value) => value !== type),
                    )
                  }
                />
                <span>{type}</span>
              </label>
            ))}
            <Button
              variant="primary"
              onClick={() => {
                patch({ workTypes: workChoice });
                setWorkChoice(null);
              }}
            >
              Apply
            </Button>
          </div>
        </Sheet>
      ) : null}
    </ProductionFlow>
  );
}
