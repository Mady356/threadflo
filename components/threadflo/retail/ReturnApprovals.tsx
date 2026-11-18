"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import { Button, Screen } from "../ui";

type Held = {
  id: string;
  sku: string;
  barcode: string;
  quantity: number;
  metadata: { returnCondition?: string; pieceRevision?: number };
};
type Approval = {
  entity: string;
  operation: string;
  stock: string;
  revision: number;
  reason: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isApproval(value: unknown, entity: string): value is Approval {
  if (!value || typeof value !== "object") return false;
  const v = value as Approval;
  return (
    v.entity === entity &&
    uuid.test(v.operation) &&
    uuid.test(v.stock) &&
    Number.isInteger(v.revision) &&
    v.revision >= 0 &&
    typeof v.reason === "string" &&
    v.reason.trim().length >= 5 &&
    v.reason.length <= 500
  );
}
export function ReturnApprovals() {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    entity = boot.data?.activeEntityId || "";
  const [rows, setRows] = useState<Held[]>([]),
    [reason, setReason] = useState(""),
    [selected, setSelected] = useState<Held | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [pending, setPending] = useState(false),
    [ready, setReady] = useState(false),
    [loading, setLoading] = useState(false),
    [next, setNext] = useState<string | null>(null),
    [cursor, setCursor] = useState("");
  const operation = useRef<Approval | null>(null),
    inFlight = useRef(new Set<string>());
  const key = `threadflo:return-approval:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  const scope = useRef(key);
  scope.current = key;
  useEffect(() => {
    setRows([]);
    setSelected(null);
    setReason("");
    setError("");
    setCursor("");
    setNext(null);
    operation.current = null;
    setPending(false);
    setReady(false);
    setBusy(inFlight.current.has(key));
    if (!entity) return;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved !== null) {
        if (!isApproval(saved, entity)) throw Error("Invalid recovery");
        operation.current = saved;
        setPending(true);
      }
      setReady(true);
    } catch {
      setError(
        "Approval recovery is unavailable. Do not submit another approval until the previous operation is resolved.",
      );
    }
  }, [key, entity]);
  useEffect(() => {
    if (!entity || auth.user?.role !== "owner") return;
    const controller = new AbortController();
    setLoading(true);
    void fetch(
      `/api/sales/return-disposition?entity=${encodeURIComponent(entity)}${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        if (controller.signal.aborted || scope.current !== key) return;
        setRows((previous) =>
          cursor
            ? [
                ...previous,
                ...body.rows.filter(
                  (row: Held) => !previous.some((saved) => saved.id === row.id),
                ),
              ]
            : body.rows,
        );
        setNext(body.next || null);
      })
      .catch((e) => {
        if (!controller.signal.aborted && scope.current === key)
          setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted && scope.current === key)
          setLoading(false);
      });
    return () => controller.abort();
  }, [entity, auth.user?.role, key, attempt, cursor]);
  async function approve() {
    if (inFlight.current.has(key) || !ready) return;
    if (!operation.current) {
      if (!selected || reason.trim().length < 5) return;
      operation.current = {
        entity,
        operation: crypto.randomUUID(),
        stock: selected.id,
        revision: Number(selected.metadata.pieceRevision || 0),
        reason: reason.trim(),
      };
      try {
        localStorage.setItem(key, JSON.stringify(operation.current));
      } catch {
        operation.current = null;
        setError("Could not retain approval identity. Nothing submitted.");
        return;
      }
    }
    const submitted = operation.current;
    inFlight.current.add(key);
    setBusy(true);
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/sales/return-disposition", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(submitted),
        }),
        body = await response.json();
      // A timeout or transport failure must replay the persisted original request.
      const rejected =
        !response.ok &&
        (body.outcome === "not_applied" ||
          [400, 401, 403].includes(response.status));
      if (response.ok || rejected) localStorage.removeItem(key);
      if (scope.current !== key) return;
      if (response.ok || rejected) {
        operation.current = null;
        setPending(false);
        setSelected(null);
        setReason("");
        setCursor("");
        setAttempt((n) => n + 1);
      }
      if (!response.ok)
        throw Error(
          body.error ||
            "Approval could not be confirmed. Check the original approval.",
        );
    } catch (e) {
      if (scope.current === key)
        setError(
          e instanceof Error ? e.message : "Could not confirm approval.",
        );
    } finally {
      inFlight.current.delete(key);
      if (scope.current === key) setBusy(false);
    }
  }
  return (
    <Screen title="Return approvals" back="/more/settings">
      {auth.user?.role !== "owner" ? (
        <p role="alert">Only an owner can release held returns.</p>
      ) : (
        <>
          <p>
            Returned items remain unavailable until an owner checks their
            condition and approves availability. Approval does not add stock or
            issue a refund.
          </p>
          {error ? <p role="alert">{error}</p> : null}
          {pending ? (
            <>
              <p>
                The original approval must be resolved before another request.
              </p>
              <Button disabled={busy || !ready} onClick={() => void approve()}>
                {busy ? "Checking…" : "Check original approval"}
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={loading || busy}
                onClick={() => {
                  setCursor("");
                  setAttempt((n) => n + 1);
                }}
              >
                Refresh held returns
              </Button>
              {loading ? <p role="status">Loading held returns…</p> : null}
              {rows.map((row) => (
                <button
                  className="retail-row"
                  key={row.id}
                  aria-pressed={selected?.id === row.id}
                  disabled={!ready || busy}
                  onClick={() => {
                    setSelected(row);
                    setReason("");
                  }}
                >
                  <span>
                    <strong>{row.sku}</strong>
                    <small>
                      {row.barcode} · {row.quantity} ·{" "}
                      {row.metadata.returnCondition}
                    </small>
                  </span>
                </button>
              ))}
              {!loading && !rows.length ? (
                <p>No held returns awaiting approval.</p>
              ) : null}
              {next ? (
                <Button disabled={loading} onClick={() => setCursor(next)}>
                  Load more held returns
                </Button>
              ) : null}
              {selected ? (
                <>
                  <p>{selected.barcode || selected.sku}</p>
                  <label>
                    Approval reason
                    <textarea
                      disabled={busy}
                      value={reason}
                      maxLength={500}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <Button
                    variant="primary"
                    disabled={!ready || busy || reason.trim().length < 5}
                    onClick={() => void approve()}
                  >
                    Approve for availability
                  </Button>
                </>
              ) : null}
            </>
          )}
        </>
      )}
    </Screen>
  );
}
