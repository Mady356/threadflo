import { Suspense } from "react";
import { SalesInvoiceIndex } from "@/components/threadflo/sales/SalesInvoiceIndex";
// Sales › Invoices tab: what customers still owe first, then paid invoices.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <SalesInvoiceIndex tab />
    </Suspense>
  );
}
