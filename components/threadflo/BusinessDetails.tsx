"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  businessProfileIssue,
  type BusinessProfile,
} from "@/lib/threadflo/business-details";
import type { ContactGstStatus } from "@/lib/threadflo/contact-gst";
import { gstStates } from "@/lib/tax/states";
import { MoreDisclosure, MoreSurface } from "./MoreSurface";
import { Button } from "./ui";
type Save = {
  entity: string;
  operationId: string;
  revision: number;
  profile: BusinessProfile;
};
export function BusinessDetails() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    scope = `threadflo:business-details:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  return <ScopedBusinessDetails key={scope} entity={entity} scope={scope} />;
}
function ScopedBusinessDetails({
  entity,
  scope,
}: {
  entity: string;
  scope: string;
}) {
  const boot = useWorkspaceBootstrap(),
    [profile, setProfile] = useState<BusinessProfile | null>(null),
    [draft, setDraft] = useState<BusinessProfile | null>(null),
    [editable, setEditable] = useState(false),
    [editing, setEditing] = useState(false),
    [legal, setLegal] = useState(false),
    [pending, setPending] = useState<Save | null>(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [attempt, setAttempt] = useState(0),
    lock = useRef(false);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    let recovery: Save | null = null;
    try {
      const retained = JSON.parse(localStorage.getItem(scope) || "null");
      if (retained?.entity === entity && retained.operationId) {
        recovery = retained;
        setPending(retained);
        setDraft(retained.profile);
        setEditing(true);
      }
    } catch {
      setError("Save recovery storage unavailable.");
    }
    void fetch(
      `/api/workspace/business-details?${new URLSearchParams({ entity })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Business details unavailable.");
        if (!controller.signal.aborted) {
          setProfile(body.profile);
          if (!recovery) setDraft(body.profile);
          setEditable(Boolean(body.editable));
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, scope, attempt]);
  function patch(value: Partial<BusinessProfile>) {
    setDraft((old) => (old ? { ...old, ...value } : old));
    setNotice("");
  }
  async function save() {
    if (lock.current || !draft || !profile || (!editable && !pending)) return;
    const issue = businessProfileIssue(draft, profile.gstin);
    if (issue && !pending) {
      setError(issue);
      setLegal(true);
      return;
    }
    const request = pending || {
      entity,
      operationId: crypto.randomUUID(),
      revision: profile.revision,
      profile: {
        ...draft,
        businessName: draft.businessName.trim(),
        gstin: draft.gstin.trim().toUpperCase(),
      },
    };
    try {
      localStorage.setItem(scope, JSON.stringify(request));
    } catch {
      setError("Could not retain this save. Nothing submitted.");
      return;
    }
    lock.current = true;
    setPending(request);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/business-details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if ([400, 404, 409].includes(response.status)) {
          localStorage.removeItem(scope);
          setPending(null);
        }
        throw Error(
          body.error || "Save not confirmed. Retry the original request.",
        );
      }
      if (
        body.profile?.entity !== entity ||
        !Number.isSafeInteger(body.profile.revision)
      )
        throw Error(
          "Save acknowledgement unavailable. Retry original request.",
        );
      localStorage.removeItem(scope);
      setPending(null);
      setProfile(body.profile);
      setDraft(body.profile);
      setEditing(false);
      setNotice(
        "Business details saved. Default godown applies to future entries.",
      );
      boot.retry();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const current = editing ? draft : profile,
    locations = (boot.data?.locations || []).filter(
      (row) =>
        row.company_entity_id === entity &&
        !["external_party", "transit"].includes(row.location_type || ""),
    ),
    changed = JSON.stringify(profile) !== JSON.stringify(draft);
  const fact = (label: string, value: string) => (
    <div className="more-fact">
      <span>{label}</span>
      <strong>{value || "Not set"}</strong>
    </div>
  );
  return (
    <MoreSurface
      title="Business details"
      back="/more/settings"
      node="2701:7989"
      action={
        profile && editable && !editing ? (
          <Button
            onClick={() => {
              setDraft(structuredClone(profile));
              setEditing(true);
              setNotice("");
            }}
          >
            Edit
          </Button>
        ) : null
      }
    >
      {boot.error ? (
        <p role="alert">
          {boot.error}
          <Button onClick={boot.retry}>Retry workspace</Button>
        </p>
      ) : null}
      {loading ? <p role="status">Loading business details…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button
            disabled={Boolean(pending) || busy}
            onClick={() => {
              setEditing(false);
              setAttempt((n) => n + 1);
            }}
          >
            Reload details
          </Button>
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {current ? (
        <>
          {editing ? (
            <fieldset className="more-form" disabled={busy || Boolean(pending)}>
              <label>
                <span>Business name</span>
                <input
                  maxLength={150}
                  value={current.businessName}
                  onChange={(event) =>
                    patch({ businessName: event.target.value })
                  }
                />
              </label>
              <label>
                <span>Default godown</span>
                <select
                  aria-label="Default godown"
                  value={current.defaultGodown}
                  onChange={(event) =>
                    patch({ defaultGodown: event.target.value })
                  }
                >
                  <option value="">Not set</option>
                  {locations.map((location) => (
                    <option value={location.id} key={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
          ) : (
            <>
              {fact("Business name", current.businessName)}
              {fact(
                "Default godown",
                locations.find((row) => row.id === current.defaultGodown)
                  ?.name || "Not set",
              )}
            </>
          )}
          <MoreDisclosure
            title="Legal & tax details"
            description="Billing name, address and GST"
            open={legal}
            onToggle={() => setLegal((value) => !value)}
          >
            {editing ? (
              <fieldset
                className="more-form"
                disabled={busy || Boolean(pending)}
              >
                <label>
                  <span>Legal business name</span>
                  <input
                    value={current.legalName}
                    maxLength={240}
                    onChange={(event) =>
                      patch({ legalName: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span>Billing address</span>
                  <textarea
                    value={current.address}
                    maxLength={500}
                    onChange={(event) => patch({ address: event.target.value })}
                  />
                </label>
                <label>
                  <span>Billing state</span>
                  <select
                    aria-label="Billing state"
                    value={current.state}
                    onChange={(event) => patch({ state: event.target.value })}
                  >
                    <option value="">Not set</option>
                    {Object.entries(gstStates).map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>GST status</span>
                  <select
                    aria-label="GST status"
                    value={current.gstStatus}
                    onChange={(event) =>
                      patch({
                        gstStatus: event.target.value as ContactGstStatus,
                        gstin: "",
                      })
                    }
                  >
                    <option>Not set</option>
                    <option>Registered</option>
                    <option>Unregistered</option>
                  </select>
                </label>
                {current.gstStatus === "Registered" ? (
                  <label>
                    <span>GSTIN</span>
                    <input
                      maxLength={15}
                      value={current.gstin}
                      onChange={(event) =>
                        patch({ gstin: event.target.value.toUpperCase() })
                      }
                    />
                    <small>Entered GSTIN is not verified.</small>
                  </label>
                ) : null}
              </fieldset>
            ) : (
              <>
                {fact("Legal business name", current.legalName)}
                {fact("Billing address", current.address)}
                {fact("Billing state", gstStates[current.state] || "")}
                {fact("GST status", current.gstStatus)}
                {current.gstStatus === "Registered" ? (
                  <>
                    {fact("GSTIN", current.gstin)}
                    <p className="more-caption">
                      GSTIN verification: Not verified
                    </p>
                  </>
                ) : null}
              </>
            )}
          </MoreDisclosure>
          {editing ? (
            <>
              <p className="more-caption">
                The default godown prefills future entries. Legal identity is
                separate from the workspace name.
              </p>
              {pending ? (
                <p role="status">
                  Save not confirmed. Check or retry the original request before
                  changing this draft.
                </p>
              ) : null}
              <div className="more-actions">
                <Button
                  disabled={busy || Boolean(pending)}
                  onClick={() => {
                    setDraft(profile);
                    setEditing(false);
                    setError("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  disabled={busy || (!pending && !changed)}
                  onClick={() => void save()}
                >
                  {busy
                    ? "Saving…"
                    : pending
                      ? "Check / retry original save"
                      : "Save"}
                </Button>
              </div>
            </>
          ) : null}
        </>
      ) : null}
    </MoreSurface>
  );
}
