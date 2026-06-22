import { Suspense } from "react";
import { SalesWorkspace } from "@/components/master/SalesWorkspace";

export default function SalesLandingPage() {
  return (
    <Suspense fallback={<div className="rounded-2xl bg-white p-3 shadow-canopy ring-1 ring-border/70">Loading Sales...</div>}>
      <SalesWorkspace />
    </Suspense>
  );
}
