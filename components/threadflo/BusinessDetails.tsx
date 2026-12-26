"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  asksTurnover,
  businessProfileIssue,
  type BusinessProfile,
  type RegistrationKind,
} from "@/lib/threadflo/business-details";
import type { ContactGstStatus } from "@/lib/threadflo/contact-gst";
import { lastClosedYear } from "@/lib/tax/compliance";
import { gstinState } from "@/lib/tax/gst";
import { gstSetupOn } from "@/lib/tax/item-gst-switch";
import { gstStates } from "@/lib/tax/states";
import { MoreDisclosure, MoreSelect, MoreSurface } from "./MoreSurface";
import { Button } from "./ui";
const indiaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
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
    // Opened from GST on your items: the part it needs is already open.
    [legal, setLegal] = useState(useSearchParams()?.get("from") === "gst"),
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
    if (!pending && !changed) {
      setEditing(false);
      setError("");
      return;
    }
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
  const fact = (label: string, value: string, empty = "Not set") => (
    <div className="more-fact">
      <span>{label}</span>
      <strong>{value || empty}</strong>
    </div>
  );
  return (
    <MoreSurface
      title="Business details"
      back="/more/settings"
      node="2965:38567"
      className={`more-settings-task more-business-details${legal || (current && current.gstStatus !== "Not set") ? " has-tax-details" : ""}`}
      action={
        profile && editing ? (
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
        ) : profile && editable ? (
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
      footer={
        editing && current ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void save()}
          >
            {busy
              ? "Saving…"
              : pending
                ? "Check / retry original save"
                : "Save changes"}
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
                <span>Business name *</span>
                <input
                  aria-label="Business name"
                  maxLength={150}
                  value={current.businessName}
                  onChange={(event) =>
                    patch({ businessName: event.target.value })
                  }
                />
              </label>
              <div className="more-business-godown">
                <span>Default godown</span>
                <MoreSelect
                  label="Default godown"
                  value={current.defaultGodown}
                  disabled={busy || Boolean(pending)}
                  options={[
                    { value: "", label: "Not set" },
                    ...locations.map((location) => ({
                      value: location.id,
                      label: location.name,
                    })),
                  ]}
                  onChange={(value) => patch({ defaultGodown: value })}
                />
              </div>
              <p className="more-caption">
                New records start with this godown. Nothing already saved changes.
              </p>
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
            description={
              !legal && current.gstStatus !== "Not set"
                ? `${current.gstStatus}${current.gstStatus === "Registered" ? (current.registrationKind ? " · Registration reviewed" : " · Review required") : ""}`
                : "Billing name, address and GST"
            }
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
                <div className="more-settings-choice">
                  <MoreSelect
                    fieldLabel="GST registration"
                    label="GST status"
                    value={current.gstStatus}
                    disabled={busy || Boolean(pending)}
                    options={["Not set", "Registered", "Unregistered"].map(
                      (value) => ({ value, label: value }),
                    )}
                    onChange={(value) =>
                      patch({ gstStatus: value as ContactGstStatus, gstin: "", reviewRegistration: "", turnoverAnswer: "" })
                    }
                  />
                </div>
                {current.gstStatus === "Registered" ? (
                  <label>
                    <span>GSTIN *</span>
                    <input aria-label="GSTIN"
                      maxLength={15}
                      value={current.gstin}
                      onChange={(event) => {
                        const gstin = event.target.value.toUpperCase(), state = gstinState(gstin);
                        // The first two digits of a complete GSTIN are its state.
                        patch({ gstin, reviewRegistration: "", turnoverAnswer: "", ...(state ? { state } : {}) });
                      }}
                    />

                  </label>
                ) : null}
                {current.gstStatus === "Registered" ? (
                  <label>
                    <span>Branch registration review</span>
                    <select value={current.reviewRegistration || ""} onChange={event =>
                      patch({ reviewRegistration: event.target.value as RegistrationKind | "", ...(event.target.value === "composition" ? { turnoverAnswer: "" } : {}) })}>
                      <option value="">Choose after reviewing the registration</option>
                      <option value="regular">I reviewed this regular registration</option>
                      <option value="composition">I reviewed this composition registration</option>
                    </select>
                  </label>
                ) : null}
                {gstSetupOn() && asksTurnover(current, profile?.gstin || "") ? <TurnoverQuestion profile={current} onAnswer={(turnoverAnswer, turnoverThrough) => patch({ turnoverAnswer, turnoverThrough })} /> : null}
                <label>
                  <span>State</span>
                  <select
                    aria-label="Billing state"
                    value={current.state}
                    onChange={(event) => patch({ state: event.target.value })}
                  >
                    <option value="" aria-label="Not set"></option>
                    {Object.entries(gstStates).map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Billing address</span>
                  <textarea
                    value={current.address}
                    maxLength={500}
                    onChange={(event) => patch({ address: event.target.value })}
                  />
                </label>
              </fieldset>
            ) : (
              <>
                {fact("Legal business name", current.legalName, "Not added")}
                {fact("GST registration", current.gstStatus)}
                {current.gstStatus === "Registered" ? (
                  <>
                    {fact("GSTIN", current.gstin)}
                    {fact("Branch registration review", current.registrationKind
                      ? (current.registrationKind === "regular" ? "Regular" : "Composition") + " · " + current.registrationReviewedOn
                      : "Review required")}
                    {gstSetupOn() && current.registrationKind === "regular" ? fact("Turnover ever above ₹5 crore", !current.turnover ? ""
                      : current.turnover.above ? "Yes" : `No, up to March ${current.turnover.through + 1}${current.turnover.through < lastClosedYear(indiaToday()) ? ". Answer again for the year after" : ""}`, "Not answered yet") : null}
                  </>
                ) : null}
                {fact("State", gstStates[current.state] || "", "Not added")}
                {fact("Billing address", current.address, "Not added")}
              </>
            )}
          </MoreDisclosure>
          {editing && pending ? (
            <p role="status">
              Save not confirmed. Check or retry the original request before
              changing this draft.
            </p>
          ) : null}
        </>
      ) : null}
    </MoreSurface>
  );
}

/** One plain question instead of a figure for every year. It names the years it covers, and comes back when one more is over. */
export function TurnoverQuestion({ profile, onAnswer }: { profile: BusinessProfile; onAnswer: (answer: "yes" | "no", through: number) => void }) {
  const through = lastClosedYear(indiaToday()), saved = profile.turnover, still = saved && (saved.above || saved.through >= through) ? (saved.above ? "yes" : "no") : "";
  const answer = profile.turnoverAnswer || still;
  return <fieldset className="more-turnover">
    <legend>Has yearly turnover ever been above ₹5 crore?</legend>
    <p>In any year from April 2017 to March {through + 1}. Count every shop on the same PAN, without GST.</p>
    <div>{([["no", "No, never"], ["yes", "Yes"]] as const).map(([value, label]) => <label key={value}><input type="radio" name="turnover" checked={answer === value} onChange={() => onAnswer(value, through)} /><span>{label}</span></label>)}</div>
    {answer === "yes" ? <p>Then bills to buyers with a GST number need an e-invoice, which threadflo cannot make yet. Those bills stay drafts for your accountant. Other bills work as usual.</p> : null}
  </fieldset>;
}
