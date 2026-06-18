import { Suspense } from "react";
import { SalesWorkspace } from "@/components/master/SalesWorkspace";

export default function SalesLandingPage() {
  return (
    <Suspense fallback={<div className="rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-ink/5">Loading Sales...</div>}>
      <SalesWorkspace />
    </Suspense>
  );
}
