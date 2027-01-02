"use client";
import { useSearchParams } from "next/navigation";
import { purchaseDraftId } from "@/lib/threadflo/purchase-drafts";
import { VoucherForm } from "@/components/threadflo/VoucherForm";
export function Entry({ voice }: { voice: boolean }) {
  const query = useSearchParams();
  return (
    <VoucherForm
      key={purchaseDraftId(query.get("draft")) || "legacy"}
      formKey="pe"
      voice={voice}
    />
  );
}
