import { MasterList } from "@/components/threadflo/Masters";
import { Suspense } from "react";
export default function Page() {
  return (
    <Suspense fallback={<p>Loading Item Master…</p>}>
      <MasterList kind="products" />
    </Suspense>
  );
}
