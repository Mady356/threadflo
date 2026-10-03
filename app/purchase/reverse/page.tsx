import { Suspense } from "react";
import { VoucherForm } from "@/components/threadflo/VoucherForm";
/** Contextual action only; the general Purchase Return navigation stays hidden. */
export default function ReversePurchase() {
  return (
    <>
      <aside className="tf-screen" role="note">
        <h2>Return / reverse purchase</h2>
        <p>
          Review the supplier, items, quantities and reason. Confirmation
          returns available stock and records a supplier credit; it does not
          erase the invoice or payments. Reserved stock and open work must be
          resolved first. Existing payments need separate reconciliation.
        </p>
      </aside>
      <Suspense fallback={<p>Loading purchase…</p>}>
        <VoucherForm formKey="pr" />
      </Suspense>
    </>
  );
}
