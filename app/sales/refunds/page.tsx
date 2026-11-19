import { Suspense } from "react";
import { RefundDetails } from "@/components/threadflo/sales/RefundDetails";
export default function Page() {
  return (
    <Suspense fallback={null}>
      <RefundDetails />
    </Suspense>
  );
}
