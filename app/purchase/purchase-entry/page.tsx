"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { purchaseDraftId } from "@/lib/threadflo/purchase-drafts";
import { VoucherForm } from "@/components/threadflo/VoucherForm";
function Entry() {
  const query = useSearchParams();
  return (
    <VoucherForm
      key={purchaseDraftId(query.get("draft")) || "legacy"}
      formKey="pe"
    />
  );
}
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Entry />
    </Suspense>
  );
}
