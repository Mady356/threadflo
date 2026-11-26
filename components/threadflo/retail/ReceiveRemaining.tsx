"use client";
import { useEffect, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { captureJSON } from "@/lib/smart-capture/client";
import { type VoucherDocument } from "@/lib/threadflo/voucher-config";
import {
  receivingAllocations,
  receiptQuantity,
  receivingErrors,
} from "@/lib/threadflo/purchase-receiving";
import { ReceivedItems } from "./ReceivedItems";
import type { Place } from "../PlaceSelect";
type Request = {
  purchaseId: string;
  eventId: string;
  revision: number;
  lines: {
    id: string;
    receivedQty: number;
    partitions: ReturnType<typeof receivingAllocations>;
  }[];
};

export function ReceiveRemaining({
  doc,
  locations,
  onClose,
  onSaved,
}: {
  doc: VoucherDocument;
  locations: Place[];
  onClose: () => void;
  onSaved: (doc: VoucherDocument) => void;
}) {
  const workspace = useWorkspaceBootstrap(),
    scope = workspace.data
      ? `${workspace.data.business.id}:${workspace.data.user.id}:${doc.h.company_entity_id}:${doc.recordId}`
      : "",
    key = `threadflo:purchase-receiving:v1:${scope}`;
  const [base, setBase] = useState(() => structuredClone(doc)),
    [draft, setDraft] = useState(() => structuredClone(doc)),
    [request, setRequest] = useState<Request | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false);
  useEffect(() => {
    if (!scope) return;
    try {
      const retained = JSON.parse(localStorage.getItem(key) || "null");
      if (retained) {
        if (retained.purchaseId !== doc.recordId)
          throw Error("Saved receipt identity does not match this purchase.");
        setRequest(retained);
        setDraft((current) => ({
          ...current,
          lines: current.lines.map((line) => {
            const saved = retained.lines.find(
              (row: Request["lines"][number]) => row.id === line.id,
            );
            return saved
              ? {
                  ...line,
                  receivedQty: saved.receivedQty,
                  receiptPartitions: JSON.stringify(saved.partitions),
                }
              : line;
          }),
        }));
      }
    } catch {
      setError(
        "Receipt recovery storage unavailable. Keep browser data and retry.",
      );
    }
    setReady(true);
  }, [key, scope, doc.recordId]);
  async function save() {
    if (busy || !ready || !scope) return;
    setBusy(true);
    setError("");
    try {
      if (!request) {
        const problems = receivingErrors(
          draft.lines,
          String(draft.h.godown || ""),
          locations.map((location) => location.id),
        );
        if (problems.length) throw Error(problems[0]);
        let changed = false;
        for (const line of draft.lines) {
          const previous = base.lines.find((row) => row.id === line.id);
          if (!previous || receiptQuantity(line) < receiptQuantity(previous))
            throw Error(
              "Earlier receipts cannot be reduced. Add only newly received stock.",
            );
          changed ||= receiptQuantity(line) > receiptQuantity(previous);
          const current = receivingAllocations(
            line,
            String(draft.h.godown || ""),
          );
          for (const allocation of receivingAllocations(
            previous,
            String(doc.h.godown || ""),
          )) {
            const next = current.find((row) => row.id === allocation.id);
            if (
              allocation.quantity > 0 &&
              (!next ||
                next.quantity < allocation.quantity ||
                next.location !== allocation.location ||
                next.colour !== allocation.colour ||
                next.size !== allocation.size)
            )
              throw Error(
                "Earlier receipts cannot be moved or reallocated here. Add only newly received stock.",
              );
          }
        }
        if (!changed)
          throw Error("Enter newly received quantities before saving.");
      }
      const intent = request || {
        purchaseId: String(doc.recordId),
        eventId: crypto.randomUUID(),
        revision: Number(base.h.receipt_revision || 0),
        lines: draft.lines.map((line) => ({
          id: line.id,
          receivedQty: Number(line.receivedQty ?? line.qty),
          partitions: receivingAllocations(line, String(draft.h.godown || "")),
        })),
      };
      // Persist the original operation before sending. Retry never generates a new ID.
      localStorage.setItem(key, JSON.stringify(intent));
      setRequest(intent);
      const result = await captureJSON(
        "/api/purchase-invoices/receiving",
        intent,
        30000,
      );
      const received = result.document as VoucherDocument;
      if (!received || received.recordId !== doc.recordId)
        throw Error(
          "The saved receipt was not acknowledged. Retry the retained request.",
        );
      localStorage.removeItem(key);
      onSaved(received);
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save received stock. The original request is retained.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function resolve() {
    if (!request || busy) return;
    setBusy(true);
    try {
      const result = await captureJSON("/api/purchase-invoices/receiving", {
          action: "resolve",
          purchaseId: request.purchaseId,
          eventId: request.eventId,
        }),
        latest = result.document as VoucherDocument;
      if (
        !latest ||
        latest.recordId !== doc.recordId ||
        !["committed", "not_committed"].includes(String(result.status))
      )
        throw Error(
          "Receipt status remains uncertain. Keep the original request.",
        );
      localStorage.removeItem(key);
      setRequest(null);
      onSaved(latest);
      if (result.status === "committed") onClose();
      else {
        setBase(structuredClone(latest));
        setDraft(structuredClone(latest));
        setError(
          "The saved request did not commit. Current receiving is loaded; review any newly received quantities.",
        );
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ReceivedItems
      doc={draft}
      locations={locations}
      update={(fn) => {
        if (request || busy) return;
        setDraft((current) => {
          const next = structuredClone(current);
          fn(next);
          return next;
        });
      }}
      onClose={onClose}
      onContinue={() => void save()}
      busy={busy}
      readOnly={Boolean(request)}
      error={error}
      recovery={request ? () => void resolve() : undefined}
      label={request ? "Retry saved receipt" : "Save received"}
    />
  );
}
