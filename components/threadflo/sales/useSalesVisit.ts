"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  meaningfulVisit,
  type SalesVisit,
  type VisitRecord,
} from "@/lib/threadflo/sales-visit";
export function useSalesVisit(initial: SalesVisit, scope: string) {
  const key = `threadflo:sales:v3:${scope}:${initial.id}`;
  const [visit, setVisit] = useState(initial),
    [completedOperation, setCompletedOperation] = useState<{id:string;action:string;recovered?:boolean}|null>(null),
    [record, setRecord] = useState<VisitRecord | null>(null),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState("Saving"),
    [error, setError] = useState(""),[accessDenied,setAccessDenied]=useState(false);
  const denied=useRef(false);
  const current = useRef(initial),
    revision = useRef(initial.revision),
    queue = useRef<Promise<unknown>>(Promise.resolve()),
    saved = useRef(""),
    lock = useRef(false),
    pending = useRef<Record<string, unknown> | null>(null),
    // An autosave request is on the wire (not a command or an unresolved failure).
    autosaving = useRef(false);
  const cache = useCallback(
    (v: SalesVisit) => {
      try {
        localStorage.setItem(key, JSON.stringify(v));
        return true;
      } catch {
        return false;
      }
    },
    [key],
  );
  useEffect(() => {
    let live = true;
    void (async () => {
      let local: SalesVisit | null = null;
      try {
        local = JSON.parse(localStorage.getItem(key) || "null");
        pending.current = JSON.parse(
          localStorage.getItem(`${key}:operation`) || "null",
        );
      } catch {
        /* Malformed local data does not replace server records. */
      }
      if(local&&(local.id!==initial.id||local.document?.h.company_entity_id!==initial.document.h.company_entity_id))local=null;
      try {
        const response = await fetch(`/api/sales/visits?id=${initial.id}`);
        const body = await response.json();
        if (!live) return;
        if (response.ok) {
          if(body.company_entity_id!==initial.document.h.company_entity_id)throw Error('This visit belongs to another store. Switch to that store or open a new visit.');
          setRecord(body);
          revision.current = body.revision;
          const remote = {
            ...body.document,
            revision: body.revision,
            status: body.status,
          };
          if (
            pending.current &&
            (body.events || []).some(
              (e: { id: string }) => e.id === pending.current?.eventId,
            )
          ) {
            setCompletedOperation({id:String(pending.current.eventId),action:String(pending.current.action),recovered:true});
            pending.current = null;
            localStorage.removeItem(`${key}:operation`);
          }
          const next =
            body.status === "active" &&
            local &&
            local.revision === body.revision &&
            Date.parse(local.updatedAt) > Date.parse(body.updated_at)
              ? local
              : remote;
          current.current = next;
          setVisit(next);
          saved.current = next === remote ? JSON.stringify(next) : "";
          cache(next);
          setStatus("Saved");
        } else if (response.status === 404) {
          if (local) {
            current.current = local;
            setVisit(local);
            revision.current = local.revision;
          }
          setStatus(local ? "Saved on this device" : "");
        } else throw Object.assign(Error(body.error || "Could not load visit"),{status:response.status});
      } catch (e) {
        if (!live) return;
        if([401,403].includes((e as {status?:number}).status||0)){
          denied.current=true;setAccessDenied(true);setStatus('Unavailable');setError((e as Error).message);setReady(true);return;
        }
        if (local) {
          current.current = local;
          setVisit(local);
          revision.current = local.revision;
        }
        setStatus(local ? "Sync pending" : "Could not save");
        setError(e instanceof Error ? e.message : "Could not load visit");
      }
      if (live) {
        setReady(true);
        if (pending.current) {
          setBusy(true);
          setError(
            "A previous operation needs reconciliation. Check its result before retrying.",
          );
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [initial.id, initial.document.h.company_entity_id, key, cache]);
  const update = useCallback(
    (fn: (v: SalesVisit) => void) => {
      // Edits continue while an autosave is in flight: its acknowledgement keeps
      // the newer local visit, which is then saved again. Commands and
      // unresolved saves still block edits until reconciled.
      if (
        denied.current || lock.current ||
        (pending.current && !autosaving.current) ||
        current.current.status !== "active"
      )
        return;
      const next = structuredClone(current.current);
      fn(next);
      next.updatedAt = new Date().toISOString();
      current.current = next;
      setVisit(next);
      setStatus(cache(next) ? "Saved on this device" : "Could not save");
    },
    [cache],
  );
  const persist = useCallback(
    (snapshot: SalesVisit) => {
      const job = queue.current
        .catch(() => undefined)
        .then(async () => {
          if(denied.current)throw Error('This visit is not authorised. Nothing submitted.');
          if (
            snapshot.status !== "active" ||
            !meaningfulVisit(snapshot) ||
            saved.current === JSON.stringify(snapshot)
          )
            return;
          if (pending.current)
            throw Error("Check save status before another save.");
          if (!navigator.onLine)
            throw Error("Not sent. Reconnect and try saving again.");
          setStatus("Saving");
          pending.current = {
            id: snapshot.id,
            eventId: crypto.randomUUID(),
            revision: revision.current,
            action: "save",
            document: snapshot,
          };
          localStorage.setItem(
            `${key}:operation`,
            JSON.stringify(pending.current),
          );
          autosaving.current = true;
          let response: Response, body: any;
          try {
            response = await fetch("/api/sales/visits", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(pending.current),
            });
            body = await response.json();
          } finally {
            autosaving.current = false;
          }
          if (!response.ok) {
            if (response.status >= 400 && response.status < 500) {
              pending.current = null;
              localStorage.removeItem(`${key}:operation`);
            }
            throw Error(body.error);
          }
          pending.current = null;
          localStorage.removeItem(`${key}:operation`);
          revision.current = body.revision;
          current.current = { ...current.current, revision: body.revision };
          setVisit(current.current);
          cache(current.current);
          setRecord(body);
          saved.current = JSON.stringify({
            ...snapshot,
            revision: body.revision,
          });
          setStatus("Saved");
          setError("");
        });
      queue.current = job;
      return job;
    },
    [cache, key],
  );
  useEffect(() => {
    if (!ready || busy || visit.status !== "active" || !meaningfulVisit(visit))
      return;
    const timer = setTimeout(
      () =>
        void persist(current.current).catch((e) => {
          setStatus(cache(current.current) ? "Sync pending" : "Could not save");
          setError(e.message);
        }),
      650,
    );
    return () => clearTimeout(timer);
  }, [visit, ready, busy, persist, cache]);
  async function reconcile() {
    setBusy(true);
    try {
      const response = await fetch(`/api/sales/visits?id=${initial.id}`);
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      const committed = (body.events || []).some(
        (e: { id: string }) => e.id === pending.current?.eventId,
      );
      if (committed) {
        accept(body);
        return true;
      }
      setError(
        "No completed operation found. Retry uses the same operation ID.",
      );
      return false;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to reconcile");
      return false;
    } finally {
      setBusy(Boolean(pending.current));
    }
  }
  function accept(body: VisitRecord) {
    if(pending.current)setCompletedOperation({id:String(pending.current.eventId),action:String(pending.current.action)});
    const next = {
      ...body.document,
      revision: body.revision,
      status: body.status,
    };
    current.current = next;
    revision.current = body.revision;
    setVisit(next);
    setRecord(body);
    cache(next);
    saved.current = JSON.stringify(next);
    pending.current = null;
    try {
      localStorage.removeItem(`${key}:operation`);
    } catch {}
    setError("");
    setStatus("Saved");
    setBusy(false);
  }
  async function command(
    action: string,
    payload: Record<string, unknown> = {},
  ) {
    if (lock.current) return false;
    const recovering=Boolean(pending.current);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!pending.current) {
        if (current.current.status === "active") await persist(current.current);
        else await queue.current.catch(() => undefined);
        pending.current = {
          id: initial.id,
          eventId: crypto.randomUUID(),
          revision: revision.current,
          action,
          document: current.current,
          payload,
        };
        // Persist the operation identity before sending any financial request.
        localStorage.setItem(
          `${key}:operation`,
          JSON.stringify(pending.current),
        );
      }
      const response = await fetch("/api/sales/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending.current),
      });
      const body = await response.json();
      if (!response.ok) {
        if (!recovering && response.status >= 400 && response.status < 500) {
          pending.current = null;
          localStorage.removeItem(`${key}:operation`);
        }
        throw Error(body.error || "Operation failed");
      }
      accept(body);
      return true;
    } catch (e) {
      setError(
        (e instanceof Error ? e.message : "Could not save") +
          (pending.current
            ? " · Result uncertain. Check saved result before retrying."
            : ""),
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(Boolean(pending.current));
    }
  }
  async function resumeLater() {
    try {
      await persist(current.current);
      return true;
    } catch (e) {
      setError(
        `Saved on this device. ${e instanceof Error ? e.message : "Cloud sync pending"}`,
      );
      return cache(current.current);
    }
  }
  return {
    visit,
    accessDenied,
    record,
    ready,
    busy,
    status,
    error,
    update,
    command,
    resumeLater,
    reconcile,
    uncertain: Boolean(pending.current) && Boolean(error) && !lock.current,
    completedOperation,
    clearCompletedOperation:()=>setCompletedOperation(null),
    retry: async () => {
      if (await reconcile()) return true;
      return command(String(pending.current?.action || "save"));
    },
  };
}
