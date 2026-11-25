"use client";
import { useEffect, useRef } from "react";
import "./duplicate-purchase.css";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { Button, Sheet, ActionLink } from "../ui";
export type DuplicateInvoice = {
  id: string;
  invoice: string;
  stage: string;
  document: VoucherDocument | null;
};
/** Consolidated 2387:3579 supersedes the old inline reversal/replace dialog.
 * A duplicate decision changes this draft only. The post command still rechecks
 * original invoices and requires a separate explicit confirmation. */
export function DuplicatePurchase({
  invoices,
  onClose,
  onChoose,
}: {
  invoices: DuplicateInvoice[];
  onClose: () => void;
  onChoose: (mode: "keep_both" | "replace", ids: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="purchase-duplicate-dialog"
      aria-label="Duplicate purchase decision"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <Sheet compact title="Possible duplicate purchase" onClose={onClose}>
        <p>
          A recorded purchase has the same supplier and invoice reference.
          Review it before recording another.
        </p>
        {invoices.map((invoice) => (
          <ActionLink
            key={invoice.id}
            variant="navigation"
            href={`/r/${encodeURIComponent(invoice.id)}`}
          >
            <span>
              {String(invoice.document?.h.supplier_name || "Recorded supplier")}
              <small>{invoice.invoice} · recorded</small>
            </span>
            <img
              src="/approved/icons/filter-chevron.svg"
              width="16"
              height="16"
              alt=""
            />
          </ActionLink>
        ))}
        <small>
          Two unfinished drafts are allowed. Only recorded purchases trigger
          this check.
        </small>
        {invoices.length === 1 ? (
          <ActionLink
            variant="primary"
            href={`/r/${encodeURIComponent(invoices[0].id)}`}
          >
            Review recorded purchase
          </ActionLink>
        ) : null}
        <Button
          onClick={() =>
            onChoose(
              "keep_both",
              invoices.map((invoice) => invoice.id),
            )
          }
        >
          Record separately
        </Button>
        <small>
          Recording separately requires confirming this draft again. It creates
          an additional purchase with its own stock and accounting effects; it
          never replaces or edits the original.
        </small>
      </Sheet>
    </dialog>
  );
}
