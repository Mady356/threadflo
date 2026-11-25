"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, NavigationAction, Sheet, taxMoney } from "../ui";
import { SupplierCreditNote } from "./SupplierCreditNote";
type Note = {
  id: string;
  reference: string;
  accounting_date: string;
  amount: number;
  attachment_id: string | null;
};
export function PurchaseCreditEvidence({
  purchaseId,
  adjustmentId,
  invoice,
  supplier,
}: {
  purchaseId: string;
  adjustmentId?: string;
  invoice: string;
  supplier: string;
}) {
  const params = useSearchParams(),
    requested = params.get("creditNote"),
    [notes, setNotes] = useState<Note[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [linking, setLinking] = useState(false),
    [viewing, setViewing] = useState(Boolean(requested));
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setNotes([]);
    const query = new URLSearchParams({ purchase: purchaseId });
    if (adjustmentId) query.set("adjustment", adjustmentId);
    void fetch(`/api/purchase-invoices/supplier-credit?${query}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        if (!controller.signal.aborted) setNotes(body.notes || []);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [purchaseId, adjustmentId, retry]);
  return (
    <>
      <NavigationAction
        disabled={loading || Boolean(error)}
        onClick={() => (notes.length ? setViewing(true) : setLinking(true))}
      >
        <span>Supplier credit note</span>
        <span>
          {loading
            ? "Checking…"
            : error
              ? "Unavailable"
              : notes.length
                ? "Linked"
                : "Add"}
        </span>
      </NavigationAction>
      {error ? (
        <p role="alert">
          {error}
          <Button
            variant="navigation"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry supplier evidence
          </Button>
        </p>
      ) : null}
      {linking ? (
        <SupplierCreditNote
          purchaseId={purchaseId}
          adjustmentId={adjustmentId}
          invoice={invoice}
          supplier={supplier}
          onClose={() => setLinking(false)}
          onLinked={(note) => {
            setNotes((current) => [
              ...current.filter((value) => value.id !== note.id),
              note,
            ]);
            setViewing(true);
          }}
        />
      ) : null}
      {viewing && !linking ? (
        <Sheet title="Supplier credit note" onClose={() => setViewing(false)}>
          <div className="purchase-credit-note-form">
            <small>
              {invoice} · {supplier}
            </small>
            {loading ? <p role="status">Loading supplier evidence…</p> : null}
            {requested &&
            !loading &&
            !notes.some((note) => note.id === requested) ? (
              <p role="alert">
                This supplier credit note is unavailable for the selected
                purchase record.
              </p>
            ) : null}
            {notes.map((note) => (
              <section className="purchase-return-summary" key={note.id}>
                <strong>{note.reference}</strong>
                <small>{note.accounting_date}</small>
                <div className="purchase-financial-row">
                  <span>Document amount</span>
                  <span>{taxMoney(Number(note.amount))}</span>
                </div>
                <small>
                  Linked documentary evidence. This link records no extra
                  credit, refund, settlement or stock movement.
                </small>
                {note.attachment_id ? (
                  <a
                    className="tf-navigation-row"
                    href={`/api/purchase-invoices/credit-file?purchase=${encodeURIComponent(purchaseId)}&id=${encodeURIComponent(note.attachment_id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View attached supplier document
                  </a>
                ) : null}
              </section>
            ))}
            <NavigationAction
              disabled={loading || Boolean(error)}
              onClick={() => setLinking(true)}
            >
              Link another supplier credit note
            </NavigationAction>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
