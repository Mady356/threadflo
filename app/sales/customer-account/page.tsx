import { Suspense } from "react";
import { SalesCreditAccount } from "@/components/threadflo/sales/SalesCreditAccount";
export default function Page() {
  return (
    <Suspense fallback={null}>
      <SalesCreditAccount />
    </Suspense>
  );
}
