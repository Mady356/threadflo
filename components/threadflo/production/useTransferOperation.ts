"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  retainedTransfer,
  transferAcknowledgement,
  transferIntentHash,
  validTransferIntent,
  type RetainedTransfer,
  type TransferIntent,
} from "@/lib/production/transfer-intent";
import type { Transfer } from "@/lib/production/transfers";

/** Durable one-operation protocol. A failed/later-denied status read never
 * discards the original command or enables a fresh financial/physical attempt. */
export function useTransferOperation(
  scope: { entity: string; actor: string; business: string },
  committed: (document: Transfer, request: TransferIntent) => void,
) {
  const { entity, actor, business } = scope;
  const cache = `threadflo:transfer:v2:${scope.business}:${scope.actor}:${scope.entity}`;
  const legacy = `threadflo:transfer:v1:${scope.business}:${scope.actor}:${scope.entity}`;
  const [pending, setPending] = useState<TransferIntent | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [corrupt, setCorrupt] = useState(false),
    [absent, setAbsent] = useState(false),
    [ready, setReady] = useState(false);
  const original = useRef<TransferIntent | null>(null),
    lock = useRef(false),
    onCommitted = useRef(committed),
    generation = useRef(0);
  onCommitted.current = committed;
  useEffect(() => {
    const version = ++generation.current;
    setReady(false);
    setError("");
    setCorrupt(false);
    setAbsent(false);
    setPending(null);
    original.current = null;
    try {
      const saved = localStorage.getItem(cache),
        older = localStorage.getItem(legacy);
      if (saved) {
        const value = retainedTransfer(JSON.parse(saved), {
          entity,
          actor,
          business,
        });
        if (!value)
          throw Error(
            "Original transfer recovery does not match this user and location.",
          );
        original.current = value.request;
        setPending(value.request);
      } else if (older) {
        const value = JSON.parse(older);
        if (!validTransferIntent(value) || value.entity !== entity)
          throw Error("Retained historical transfer could not be verified.");
        const envelope: RetainedTransfer = {
          version: 2,
          actor,
          business,
          request: value,
        };
        localStorage.setItem(cache, JSON.stringify(envelope));
        original.current = value;
        setPending(value);
      }
    } catch (reason) {
      setCorrupt(true);
      setError(
        `${(reason as Error).message} The device copy is preserved; do not confirm another transfer.`,
      );
    }
    setReady(true);
    return () => {
      generation.current = version + 1;
    };
    // The immutable scalar scope owns this cache; new object identities do not reset recovery.
  }, [cache, legacy, entity, actor, business]);
  useEffect(() => {
    if (!pending) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pending]);
  const finish = useCallback(
    (document: Transfer, request: TransferIntent) => {
      try {
        localStorage.removeItem(cache);
        localStorage.removeItem(legacy);
      } catch {
        setError(
          "Transfer recorded. Device recovery copy could not be cleared; a later check will reopen this same result.",
        );
      }
      original.current = null;
      setPending(null);
      setAbsent(false);
      onCommitted.current(document, request);
    },
    [cache, legacy],
  );
  async function submit(candidate?: TransferIntent) {
    if (lock.current || corrupt || !ready) return false;
    const retry = Boolean(original.current),
      request = original.current || candidate;
    if (!validTransferIntent(request) || request.entity !== scope.entity) {
      setError(
        "Review the exact transfer identity and quantities. Nothing submitted.",
      );
      return false;
    }
    if (
      original.current &&
      candidate &&
      JSON.stringify(candidate) !== JSON.stringify(original.current)
    ) {
      setError("Keep the original transfer request unchanged.");
      return false;
    }
    const immutable = JSON.parse(JSON.stringify(request)) as TransferIntent;
    try {
      localStorage.setItem(
        cache,
        JSON.stringify({
          version: 2,
          actor: scope.actor,
          business: scope.business,
          request: immutable,
        } satisfies RetainedTransfer),
      );
    } catch {
      setError("Could not retain the exact transfer. Nothing submitted.");
      return false;
    }
    original.current = immutable;
    setPending(immutable);
    lock.current = true;
    setBusy(true);
    setError("");
    setAbsent(false);
    const version = generation.current;
    try {
      const hash = await transferIntentHash(immutable),
        response = await fetch("/api/production/transfers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(immutable),
        }),
        body = await response.json();
      if (version !== generation.current) return false;
      if (!response.ok) {
        // Only a first, explicitly rolled-back attempt may return to editing. An
        // interrupted original remains retained even if a later retry is denied.
        if (!retry && body.code === "transfer_not_committed") {
          localStorage.removeItem(cache);
          localStorage.removeItem(legacy);
          original.current = null;
          setPending(null);
        }
        throw Error(
          body.error ||
            "Transfer status not confirmed. Check the original operation.",
        );
      }
      const document = transferAcknowledgement(body, immutable, hash);
      if (!document)
        throw Error(
          "Transfer acknowledgement does not match the original request. Check its status.",
        );
      finish(document, immutable);
      return true;
    } catch (reason) {
      if (version === generation.current) setError((reason as Error).message);
      return false;
    } finally {
      lock.current = false;
      if (version === generation.current) setBusy(false);
    }
  }
  async function check() {
    const request = original.current;
    if (lock.current || !request || corrupt) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const version = generation.current;
    try {
      const hash = await transferIntentHash(request),
        query = new URLSearchParams({
          entity: scope.entity,
          id: request.document.id,
          operation: request.operation,
          hash,
        }),
        response = await fetch(`/api/production/transfers?${query}`, {
          cache: "no-store",
        }),
        body = await response.json();
      if (version !== generation.current) return;
      if (!response.ok)
        throw Error(body.error || "Original transfer status unavailable.");
      const document = transferAcknowledgement(body, request, hash);
      if (document) {
        finish(document, request);
        return;
      }
      if (
        body.version === 1 &&
        body.entity === request.entity &&
        body.operation === request.operation &&
        body.requestHash === hash &&
        body.notRecordedAtRead === true &&
        body.retryOriginalOnly === true
      ) {
        setAbsent(true);
        return;
      }
      throw Error(
        "Original transfer status could not be verified. Keep the same request.",
      );
    } catch (reason) {
      if (version === generation.current) setError((reason as Error).message);
    } finally {
      lock.current = false;
      if (version === generation.current) setBusy(false);
    }
  }
  return {
    pending,
    busy,
    error,
    corrupt,
    absent,
    ready,
    submit,
    check,
    clearError: () => setError(""),
  };
}
