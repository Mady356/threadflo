import { ItemEditor } from "@/components/threadflo/Masters";
import { Suspense } from "react";
export default function Page() {
  return (
    <Suspense fallback={<p>Loading new item…</p>}>
      <ItemEditor />
    </Suspense>
  );
}
