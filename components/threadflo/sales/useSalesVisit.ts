"use client";
import { beginRefreshActivity } from "@/lib/pwa-refresh";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  meaningfulVisit,
  type SalesVisit,
  type VisitRecord,
} from "@/lib/threadflo/sales-visit";
import {salesVisitForDisplay} from '@/lib/threadflo/sales-visit-display';
import {ScannerDraftSaveUnconfirmed,assertVisitSource,validVisitRecovery,retainedConfirmationVisit} from '@/lib/threadflo/sales-visit-recovery';
export function useSalesVisit(initial: SalesVisit, scope: string) {
  const key = `threadflo:sales:v3:${scope}:${initial.id}`;
  const [visit, setVisit] = useState(initial),
    [completedOperation, setCompletedOperation] = useState<{id:string;action:string;recovered?:boolean}|null>(null),
    [record, setRecord] = useState<VisitRecord | null>(null),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState("Saving"),
    [error, setError] = useState(""),[accessDenied,setAccessDenied]=useState(false);
  const denied=useRef(false),corruptPending=useRef(false),knownFailure=useRef(false);
  const [lastAttemptRejected,setLastAttemptRejected]=useState(false);
  const [lastRejection,setLastRejection]=useState<{action:string;status:number}|null>(null),
    [reconciliation,setReconciliation]=useState<"unchecked"|"not_found"|"unavailable">("unchecked");
  const reconciliationRead=useRef<"unchecked"|"not_found"|"unavailable">("unchecked");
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
      } catch {
        /* Malformed local data does not replace server records. */
      }
      try {
        const raw=localStorage.getItem(`${key}:operation`);
        if(raw){const original=JSON.parse(raw);if(!validVisitRecovery(original,initial.id,String(initial.document.h.company_entity_id)))throw Error();retainedConfirmationVisit(original,initial.id,String(initial.document.h.company_entity_id));pending.current=original;}
      }catch{corruptPending.current=true;setError("The original operation identity could not be recovered. No new operation can be submitted; the stored request has been retained.");}
      if(local&&(local.id!==initial.id||local.document?.h.company_entity_id!==initial.document.h.company_entity_id))local=null;
      try {
        const response = await fetch(`/api/sales/visits?id=${initial.id}`);
        const body = await response.json();
        if (!live) return;
        if (response.ok) {
          assertVisitSource(body, initial.id, String(initial.document.h.company_entity_id), pending.current);
          if(body.company_entity_id!==initial.document.h.company_entity_id)throw Error('This visit belongs to another store. Switch to that store or open a new visit.');
          setRecord(body);
          revision.current = body.revision;
          const remote = salesVisitForDisplay(body);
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
          const next = retainedConfirmationVisit(pending.current, initial.id, String(initial.document.h.company_entity_id)) || (
            body.status === "active" &&
            local &&
            local.revision === body.revision &&
            Date.parse(local.updatedAt) > Date.parse(body.updated_at)
              ? local
              : remote);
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
        if (pending.current || corruptPending.current) {
          setBusy(true);
          if(!corruptPending.current)setError(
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
        denied.current || corruptPending.current || lock.current ||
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
      return next;
    },
    [cache],
  );
  const persist = useCallback(
    (snapshot: SalesVisit) => {
      const job = queue.current
        .catch(() => undefined)
        .then(async () => {
          if(denied.current||corruptPending.current)throw Error('This visit or its original operation is unavailable. Nothing submitted.');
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
              knownFailure.current = true;
            }
            throw Error(body.error);
          }
          assertVisitSource(body, initial.id, String(initial.document.h.company_entity_id), pending.current);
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
    [cache, key, initial.id, initial.document.h.company_entity_id],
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
    if(corruptPending.current)return false;
    reconciliationRead.current="unchecked";setReconciliation("unchecked");
    setBusy(true);
    try {
      const response = await fetch(`/api/sales/visits?id=${initial.id}`, {cache:"no-store"});
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      assertVisitSource(body, initial.id, String(initial.document.h.company_entity_id), pending.current);
      const committed = (body.events || []).some(
        (e: { id: string }) => e.id === pending.current?.eventId,
      );
      if (committed) {
        accept(body);
        return true;
      }
      reconciliationRead.current="not_found";setReconciliation("not_found");
      setError(
        "No completed operation found. Retry uses the same operation ID.",
      );
      return false;
    } catch (e) {
      reconciliationRead.current="unavailable";setReconciliation("unavailable");
      setError(e instanceof Error ? e.message : "Unable to reconcile");
      return false;
    } finally {
      setBusy(Boolean(pending.current));
    }
  }
  function accept(body: VisitRecord) {
    assertVisitSource(body, initial.id, String(initial.document.h.company_entity_id), pending.current);
    if(pending.current)setCompletedOperation({id:String(pending.current.eventId),action:String(pending.current.action)});
    const next = salesVisitForDisplay(body);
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
    setLastRejection(null);
    setLastAttemptRejected(false);
    reconciliationRead.current="unchecked";setReconciliation("unchecked");
    knownFailure.current = false;
    setStatus("Saved");
    setBusy(false);
  }
  async function command(
    action: string,
    payload: Record<string, unknown> = {},
  ) {
    if (lock.current||denied.current||corruptPending.current) return false;
    lock.current = true;
    const endActivity = beginRefreshActivity();
    setBusy(true);
    setError("");
    setLastRejection(null);
    setLastAttemptRejected(false);
    reconciliationRead.current="unchecked";setReconciliation("unchecked");
    // An autosave on the wire is not an operation to recover. Let it settle so
    // this command is not replaced by a replay of that save.
    if (autosaving.current) await queue.current.catch(() => undefined);
    const recovering=Boolean(pending.current);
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
      const sent = pending.current;
      const response = await fetch("/api/sales/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sent),
      });
      const body = await response.json();
      if (!response.ok) {
        // Display this attempt's actual error without treating a later denial
        // as proof that the retained original operation never committed.
        setLastAttemptRejected(true);
        if (!recovering && response.status >= 400 && response.status < 500) {
          pending.current = null;
          localStorage.removeItem(`${key}:operation`);
          knownFailure.current = true;
          setLastRejection({action,status:response.status});
        }
        throw Error(body.error || "Operation failed");
      }
      accept(body);
      // Recovering a different retained operation is not this command's success.
      return sent?.action === action;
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
      endActivity();
      setBusy(Boolean(pending.current));
    }
  }
  async function resumeLater() {
    try {
      await persist(current.current);
      return true;
    } catch (e) {
      const retained = cache(current.current);
      setStatus(retained ? "Sync pending" : "Could not save");
      setError(
        `${retained ? "Saved on this device." : "This draft could not be retained. Keep this screen open."} ${e instanceof Error ? e.message : "Cloud sync pending"}`,
      );
      return retained;
    }
  }
  return {
    visit,
    accessDenied,
    lastRejection,
    lastAttemptRejected,
    reconciliation,
    pendingAction: pending.current ? String(pending.current.action) : null,
    record,
    ready,
    busy,
    status,
    error,
    update,
    command,
    resumeLater,
    saveScannerChange: async (change:(draft:SalesVisit)=>void) => {
      const snapshot=update(change);
      if (!snapshot) throw Error("Check the current draft save before adding another label.");
      try { await persist(snapshot); }
      catch (e) {
        const message=(e instanceof Error ? e.message+" " : "")+"Check the saved draft before retrying.";
        setError(message);
        throw new ScannerDraftSaveUnconfirmed(message);
      }
    },
    async checkScannerSave(stockId:string,retry:boolean):Promise<"saved"|"retryable"|"unconfirmed"> {
      await queue.current.catch(()=>undefined);
      const operation=pending.current;
      if(denied.current || corruptPending.current || lock.current) return "unconfirmed";
      if(operation) {
        const original=operation.document as SalesVisit;
        if(operation.action!=="save" || !original.document.lines.some(line=>line.stockId===stockId))return "unconfirmed";
        if(await reconcile())return current.current.document.lines.some(line=>line.stockId===stockId)?"saved":"unconfirmed";
        if(reconciliationRead.current!=="not_found")return "unconfirmed";
        if(!retry)return "retryable";
        if(await command("save"))return current.current.document.lines.some(line=>line.stockId===stockId)?"saved":"unconfirmed";
        return "unconfirmed";
      }
      const response=await fetch(`/api/sales/visits?id=${initial.id}`,{cache:"no-store"});
      if(response.ok) {
        const body=await response.json();
        assertVisitSource(body,initial.id,String(initial.document.h.company_entity_id));
        if(salesVisitForDisplay(body).document.lines.some(line=>line.stockId===stockId)){setRecord(body);return "saved";}
      } else if(response.status!==404)return "unconfirmed";
      if(knownFailure.current || !current.current.document.lines.some(line=>line.stockId===stockId))return "unconfirmed";
      if(!retry)return "retryable";
      await persist(current.current);
      const verified=await fetch(`/api/sales/visits?id=${initial.id}`,{cache:"no-store"});
      if(!verified.ok)return "unconfirmed";
      const body=await verified.json();
      assertVisitSource(body,initial.id,String(initial.document.h.company_entity_id));
      return salesVisitForDisplay(body).document.lines.some(line=>line.stockId===stockId)?"saved":"unconfirmed";
    },
    reconcile,
    // A successfully rechecked stock conflict may dismiss only a definitive
    // rejection. Never erase the identity or error of an ambiguous write.
    acknowledgeKnownFailure: () => {
      if (!knownFailure.current || pending.current || lock.current || denied.current || corruptPending.current) return false;
      knownFailure.current = false;
      setError("");
      return true;
    },
    uncertain: Boolean(pending.current) && Boolean(error) && !lock.current,
    completedOperation,
    clearCompletedOperation:()=>setCompletedOperation(null),
    retry: async () => {
      if (await reconcile()) return true;
      // A denied/unavailable read is not evidence that the original write
      // failed. Only an authorised fresh absence permits the same request.
      if(!pending.current || reconciliationRead.current!=="not_found")return false;
      return command(String(pending.current.action));
    },
  };
}
