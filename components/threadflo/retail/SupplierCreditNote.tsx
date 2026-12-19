"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { captureJSON } from "@/lib/smart-capture/client";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { Button, Sheet, EditableField, NavigationAction, IconButton, money, taxMoney } from "../ui";

export function SupplierCreditNoteView({ purchaseId, note, invoice, supplier, expected, onClose }: {
  purchaseId: string; note: { reference: string; accounting_date?: string; amount: number; attachment_id?: string | null };
  invoice: string; supplier: string; expected: number; onClose: () => void;
}) {
  const savedDate = new Date(`${note.accounting_date || ""}T12:00:00`),
    date = Number.isNaN(savedDate.getTime()) ? note.accounting_date || "Date unavailable" : savedDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  return <div className="purchase-supplier-credit-overlay">
    <Sheet compact title="Supplier credit note" onClose={onClose} headerAction={<IconButton icon="return-close" label="Close" onClick={onClose} />}>
      <div className="purchase-credit-note-form" data-figma-node="2387:10235">
        <small>{invoice} · {supplier}</small>
        <EditableField label="Credit note number"><input aria-label="Linked credit note number" readOnly value={note.reference} /></EditableField>
        <EditableField label="Date"><input aria-label="Linked credit note date" readOnly value={date} /></EditableField>
        <EditableField label="Credit amount (₹)"><input aria-label="Linked credit note amount" readOnly value={taxMoney(note.amount)} /></EditableField>
        <small>Expected from return: {taxMoney(expected)} · verify supplier document</small>
        {note.attachment_id ? <a className="purchase-credit-file" aria-label="View attached supplier document" href={`/api/purchase-invoices/credit-file?purchase=${encodeURIComponent(purchaseId)}&id=${encodeURIComponent(note.attachment_id)}`} target="_blank" rel="noopener noreferrer">Attached supplier document</a> : <small>No document attached.</small>}
      </div>
      <Button variant="primary" onClick={onClose}>Done</Button>
    </Sheet>
  </div>;
}
export function SupplierCreditNote({
  purchaseId,
  batchId,
  adjustmentId,
  invoice,
  supplier,
  expected,
  onClose,
  onLinked,
}: {
  purchaseId: string;
  batchId?: string;
  adjustmentId?: string;
  invoice: string;
  supplier: string;
  expected?: number;
  onClose: () => void;
  onLinked: (note: any) => void;
}) {
  const workspace = useWorkspaceBootstrap(),
    [reference, setReference] = useState(""),
    [date, setDate] = useState(accountingToday()),
    [amount, setAmount] = useState(
      expected === undefined ? "" : String(expected),
    ),
    [file, setFile] = useState<File | null>(null),
    [fileId, setFileId] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<any>(null),
    [ready, setReady] = useState(false),
    lock = useRef(false),
    input = useRef<HTMLInputElement>(null);
  const scope = workspace.data
      ? `${workspace.data.business.id}:${workspace.data.user.id}:${purchaseId}:${batchId || (adjustmentId ? `adjustment:${adjustmentId}` : "original")}`
      : "",
    key = `threadflo:purchase-credit-note:v1:${scope}`;
  useEffect(() => {
    if (!scope) return;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved) {
        setPending(saved);
        setReference(saved.reference);
        setDate(saved.date);
        setAmount(String(saved.amount));
        setFileId(saved.attachmentId || "");
      }
    } catch {
      setError("Credit-note recovery unavailable. Keep browser data.");
    }
    setReady(true);
  }, [key, scope]);
  async function link() {
    if (!ready || busy || lock.current || !scope) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      let attachmentId = pending?.attachmentId || fileId;
      if (file && !pending) {
        const id = fileId || crypto.randomUUID();
        setFileId(id);
        const form = new FormData();
        form.set("id", id);
        form.set("purchaseId", purchaseId);
        if (batchId) form.set("batchId", batchId);
        if (adjustmentId) form.set("adjustmentId", adjustmentId);
        form.set("file", file);
        const response = await fetch("/api/purchase-invoices/credit-file", {
            method: "POST",
            body: form,
          }),
          body = await response.json();
        if (!response.ok) throw Error(body.error);
        attachmentId = body.id;
      }
      const request = pending || {
        id: crypto.randomUUID(),
        purchaseId,
        ...(batchId ? { batchId } : {}),
        ...(adjustmentId ? { adjustmentId } : {}),
        reference: reference.trim(),
        date,
        amount: Number(amount),
        attachmentId: attachmentId || null,
      };
      localStorage.setItem(key, JSON.stringify(request));
      setPending(request);
      const saved = await captureJSON(
        "/api/purchase-invoices/supplier-credit",
        request,
        30000,
      );
      if (saved.id !== request.id)
        throw Error(
          "Credit-note acknowledgment missing. Retry the retained request.",
        );
      localStorage.removeItem(key);
      onLinked(saved);
      onClose();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function resolve() {
    if (!pending || busy) return;
    setBusy(true);
    try {
      const result = await captureJSON(
        "/api/purchase-invoices/supplier-credit",
        {
          action: "resolve",
          purchaseId,
          ...(batchId ? { batchId } : {}),
          ...(adjustmentId ? { adjustmentId } : {}),
          id: pending.id,
        },
        30000,
      );
      if (result.status === "committed") {
        localStorage.removeItem(key);
        onLinked(result.record);
        onClose();
      } else if (result.status === "not_committed") {
        localStorage.removeItem(key);
        setPending(null);
        setError(
          "The saved link did not commit and has been fenced off. Verify its details before linking again.",
        );
      } else
        throw Error(
          "Credit-note status remains uncertain. Keep its saved details.",
        );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="purchase-supplier-credit-overlay">
    <Sheet compact title="Supplier credit note" onClose={onClose} paused={busy}>
      <div className="purchase-credit-note-form" data-figma-node="2387:10137">
        <small>
          {invoice} · {supplier}
        </small>
        <EditableField label="Credit note number">
          <input
            aria-label="Credit note number"
            maxLength={100}
            value={reference}
            disabled={Boolean(pending) || busy}
            onChange={(event) => setReference(event.target.value)}
          />
        </EditableField>
        <EditableField label="Date">
          <input
            aria-label="Credit note date"
            type="date"
            value={date}
            disabled={Boolean(pending) || busy}
            onChange={(event) => setDate(event.target.value)}
          />
        </EditableField>
        <EditableField label="Credit amount (₹)">
          <input
            aria-label="Credit note amount"
            type="number"
            min="0"
            step="0.01"
            value={amount}
            disabled={Boolean(pending) || busy}
            onChange={(event) => setAmount(event.target.value)}
          />
        </EditableField>
        <small>
          {expected === undefined ? (
            "Documentary evidence only · enter the amount shown by the supplier. No extra credit, refund or stock movement is recorded."
          ) : (
            <>
              Expected from return: {money(expected)} · verify supplier document
            </>
          )}
        </small>
        <input
          hidden
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) {
              setFile(selected);
              setFileId(crypto.randomUUID());
            }
          }}
        />
        <NavigationAction
          className="purchase-credit-attachment"
          aria-label={file || fileId ? "Document attached · replace" : undefined}
          disabled={Boolean(pending) || busy}
          onClick={() => input.current?.click()}
        >
          {file || fileId
            ? file ? `${file.name} · attached` : "Supplier document attached"
            : "+ Attach photo or PDF"}
        </NavigationAction>
        {error ? <p role="alert">{error}</p> : null}
        {error && pending ? (
          <Button
            variant="navigation"
            disabled={busy}
            onClick={() => void resolve()}
          >
            Check original credit-note state
          </Button>
        ) : null}
        <Button
          variant="primary"
          disabled={
            !ready ||
            !reference.trim() ||
            !Number.isFinite(Number(amount)) ||
            Number(amount) <= 0 ||
            (expected !== undefined &&
              Math.abs(Number(amount) - expected) > 0.01)
          }
          loading={busy}
          onClick={() => void link()}
        >
          {pending ? "Check / retry saved credit note" : "Link credit note"}
        </Button>
        <NavigationAction disabled={busy} onClick={onClose}>
          Cancel
        </NavigationAction>
      </div>
    </Sheet>
    </div>
  );
}
