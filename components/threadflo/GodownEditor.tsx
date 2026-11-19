"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Button } from "./ui";
import { ProductionFlow } from "./production/ProductionFlow";
type Save = {
  id: string;
  entity: string;
  name: string;
  note: string;
  revision: number;
};
export function GodownEditor({
  entity,
  id,
  onClose,
  onSaved,
}: {
  entity: string;
  id?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const auth = useAuth(),
    [form, setForm] = useState<Save>({
      id: id || crypto.randomUUID(),
      entity,
      name: "",
      note: "",
      revision: 0,
    }),
    [ready, setReady] = useState(!id),
    [pending, setPending] = useState<Save | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    lock = useRef(false),
    cache = `threadflo:godown-save:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${id || "new"}`;
  useEffect(() => {
    let live = true;
    try {
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained?.entity === entity && retained.id) {
        setPending(retained);
        setForm(retained);
        setReady(true);
        return;
      }
    } catch {
      setError("Godown recovery storage unavailable.");
    }
    if (id)
      void fetch(
        `/api/workspace/locations?${new URLSearchParams({ entity, id })}`,
        { cache: "no-store" },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw Error(body.error || "Godown unavailable");
          const row = body.locations?.[0];
          if (!row) throw Error("Godown unavailable");
          if (live) {
            setForm({
              id,
              entity,
              name: row.name,
              note: row.location_note,
              revision: row.detail_revision,
            });
            setReady(true);
          }
        })
        .catch((reason) => {
          if (live) setError(reason.message);
        });
    return () => {
      live = false;
    };
  }, [cache, entity, id, attempt]);
  async function save() {
    if (lock.current || !ready) return;
    const request = pending || form;
    try {
      localStorage.setItem(cache, JSON.stringify(request));
    } catch {
      setError("Could not retain this save. Nothing submitted.");
      return;
    }
    setPending(request);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/locations", {
          method: request.revision ? "PATCH" : "POST",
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
      onSaved();
      onClose();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <ProductionFlow
      label={id ? "Edit godown" : "Add godown"}
      locked={busy}
      onClose={onClose}
    >
      <header className="wf-task-header">
        <button disabled={busy} aria-label="Back from godown" onClick={onClose}>
          <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
        </button>
        <div>
          <h1>{id ? "Edit godown" : "Add godown"}</h1>
          <small>
            {id
              ? "Identity and stock history are unchanged."
              : "Create a location for stored stock."}
          </small>
        </div>
      </header>
      <div className="wf-master-body wf-master-form wf-godown-form">
        <fieldset disabled={!ready || busy || Boolean(pending)}>
          <label>
            Godown name
            <input
              maxLength={120}
              value={form.name}
              onChange={(event) =>
                setForm({ ...form, name: event.target.value })
              }
            />
          </label>
          <label>
            Location note
            <input
              maxLength={500}
              value={form.note}
              onChange={(event) =>
                setForm({ ...form, note: event.target.value })
              }
            />
          </label>
        </fieldset>
        {error ? <p role="alert">{error}</p> : null}
        {!ready ? (
          <Button onClick={() => setAttempt((value) => value + 1)}>
            Reload godown
          </Button>
        ) : null}
        {pending ? (
          <p role="status">
            Save not confirmed. Check the original request before editing.
          </p>
        ) : null}
        <Button
          variant="primary"
          disabled={!ready || busy || !form.name.trim()}
          onClick={() => void save()}
        >
          {busy
            ? "Saving…"
            : pending
              ? "Check / retry original save"
              : "Save godown"}
        </Button>
      </div>
    </ProductionFlow>
  );
}
