"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  visitLabel,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, Sheet, money } from "../ui";
type Draft = {
  id: string;
  revision: number;
  status: "active" | "discarded";
  document: SalesVisit;
  updated_at: string;
};
type Operation = {
  entity: string;
  id: string;
  revision: number;
  operation: string;
  action: "rename" | "discard" | "restore";
  name: string;
};
export function DraftSales() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    router = useRouter(),
    scope = `${auth.user?.businessId}:${auth.user?.id}:${entity}`,
    cache = `threadflo:sales-draft-operation:v1:${scope}`;
  const [rows, setRows] = useState<Draft[]>([]),
    [removed, setRemoved] = useState<Draft[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [removedOffset, setRemovedOffset] = useState(0),
    [removedNext, setRemovedNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Operation | null>(null),
    [attempt, setAttempt] = useState(0),
    [rename, setRename] = useState<Draft | null>(null),
    [name, setName] = useState(""),
    [discard, setDiscard] = useState<Draft | null>(null),
    lock = useRef(false);
  useEffect(() => {
    setRows([]);
    setRemoved([]);
    setOffset(0);
    setRemovedOffset(0);
    try {
      setPending(JSON.parse(localStorage.getItem(cache) || "null"));
    } catch {
      setError("Recovery storage unavailable.");
    }
  }, [cache]);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const read = async (discarded: boolean, start: number) => {
      const response = await fetch(
          `/api/sales/drafts?${new URLSearchParams({ entity, offset: String(start), discarded: discarded ? "1" : "0" })}`,
          { cache: "no-store", signal: controller.signal },
        ),
        body = await response.json();
      if (!response.ok) throw Error(body.error || "Draft sales unavailable");
      return body;
    };
    void Promise.all([read(false, offset), read(true, removedOffset)])
      .then(([active, recent]) => {
        if (controller.signal.aborted) return;
        const merge = (old: Draft[], added: Draft[], start: number) =>
          start
            ? [
                ...old,
                ...added.filter(
                  (row) => !old.some((prior) => prior.id === row.id),
                ),
              ]
            : added;
        setRows((old) => merge(old, active.drafts, offset));
        setRemoved((old) => merge(old, recent.drafts, removedOffset));
        setNext(active.next);
        setRemovedNext(recent.next);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, offset, removedOffset, attempt]);
  async function run(row: Draft, action: Operation["action"], label = "") {
    if (lock.current) return;
    const request = pending || {
      entity,
      id: row.id,
      revision: row.revision,
      operation: crypto.randomUUID(),
      action,
      name: label,
    };
    try {
      localStorage.setItem(cache, JSON.stringify(request));
    } catch {
      setError("Could not retain the request. Nothing submitted.");
      return;
    }
    setPending(request);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/sales/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if ([400, 401, 403, 409].includes(response.status)) {
          setPending(null);
          localStorage.removeItem(cache);
        }
        throw Error(body.error || "Draft action not confirmed.");
      }
      localStorage.removeItem(cache);
      setPending(null);
      setRename(null);
      setDiscard(null);
      const localKey = `threadflo:sales:v3:${scope}:${row.id}`;
      if (!localStorage.getItem(localKey + ":operation"))
        localStorage.removeItem(localKey);
      setOffset(0);
      setRemovedOffset(0);
      setAttempt((value) => value + 1);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const locked = busy || Boolean(pending);
  return (
    <section
      className="wf-master-screen wf-drafts"
      data-figma-node="2188:13488"
    >
      <header className="wf-task-header">
        <Link className="wf-back" href="/sales" aria-label="Back to Sales">
          <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
        </Link>
        <div>
          <h1>Draft sales</h1>
          <small>Drafts</small>
        </div>
      </header>
      <div className="wf-master-body">
        {error ? (
          <p role="alert">
            {error}
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Reload drafts
            </Button>
          </p>
        ) : null}
        {pending ? (
          <section className="wf-review-card" role="status">
            <p>
              Save status is uncertain. Check the original request before
              changing this draft.
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                void run(
                  { id: pending.id } as Draft,
                  pending.action,
                  pending.name,
                )
              }
            >
              Check / retry original request
            </Button>
          </section>
        ) : null}
        {rows.map((row) => {
          const visit = row.document,
            quantity = visit.document.lines.reduce(
              (sum, line) => sum + number(line.qty),
              0,
            );
          return (
            <section key={row.id} className="wf-review-card">
              <strong>
                {visitLabel(visit)} ·{" "}
                {new Date(row.updated_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                })}
              </strong>
              <small>
                Saved · {quantity} pieces ·{" "}
                {boot.data?.locations.find(
                  (place) => place.id === visit.document.h.godown,
                )?.name || "Godown not set"}
              </small>
              <p>
                {visit.document.lines
                  .map((line) => `${line.name} × ${line.qty}`)
                  .join(" + ") || "No items selected yet"}
              </p>
              <small>
                {visit.document.h.sale_type || "Retail"} ·{" "}
                {money(visitTotals(visit).net)}
              </small>
              <Button
                disabled={locked}
                onClick={() => router.push(`/sales?visit=${row.id}`)}
              >
                Resume draft
              </Button>
              <Button
                disabled={locked}
                onClick={() => {
                  setRename(row);
                  setName(
                    String(visit.document.h.draft_name || visitLabel(visit)),
                  );
                }}
              >
                Rename draft
              </Button>
              <button
                className="wf-text-action"
                disabled={locked}
                onClick={() => setDiscard(row)}
              >
                Discard draft
              </button>
            </section>
          );
        })}
        {!loading && !error && !rows.length ? (
          <p>No unfinished sales.</p>
        ) : null}
        {next !== null ? (
          <Button disabled={loading} onClick={() => setOffset(next)}>
            Load more drafts
          </Button>
        ) : null}
        {removed.length ? (
          <section className="wf-review-card">
            <strong>Recently discarded</strong>
            {removed.map((row) => (
              <div className="wf-discarded-row" key={row.id}>
                <small>{visitLabel(row.document)}</small>
                <Button
                  disabled={locked}
                  onClick={() => void run(row, "restore")}
                >
                  Restore draft
                </Button>
              </div>
            ))}
            {removedNext !== null ? (
              <Button
                disabled={loading}
                onClick={() => setRemovedOffset(removedNext)}
              >
                Earlier discarded drafts
              </Button>
            ) : null}
          </section>
        ) : null}
        {loading ? <p role="status">Loading draft sales…</p> : null}
        <p className="wf-caption">
          A draft name is not a customer identity. Resume preserves the selected
          customer, items and selling context. No stock is reserved.
        </p>
      </div>
      <footer className="wf-action-bar">
        <Button
          variant="primary"
          disabled={locked}
          onClick={() => router.push(`/sales?visit=${crypto.randomUUID()}`)}
        >
          New shopper
        </Button>
      </footer>
      {rename ? (
        <Sheet
          title="Rename draft"
          onClose={() => {
            if (!busy) setRename(null);
          }}
        >
          <label className="pr-field">
            Draft name
            <input
              maxLength={120}
              disabled={locked}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={locked || !name.trim()}
            onClick={() => void run(rename, "rename", name.trim())}
          >
            Save name
          </Button>
        </Sheet>
      ) : null}
      {discard ? (
        <Sheet
          title="Discard draft"
          onClose={() => {
            if (!busy) setDiscard(null);
          }}
        >
          <p>
            This keeps the draft in Recently discarded. No invoice, stock
            movement or payment is recorded.
          </p>
          <Button
            variant="danger"
            disabled={locked}
            onClick={() => void run(discard, "discard")}
          >
            Discard draft
          </Button>
          <Button disabled={busy} onClick={() => setDiscard(null)}>
            Keep draft
          </Button>
        </Sheet>
      ) : null}
    </section>
  );
}
