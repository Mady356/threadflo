"use client";

import { Suspense, type ReactNode } from "react";
import { OwnerShell } from "@/components/owner/OwnerShell";

export default function OwnerLayout({ children }: { children: ReactNode }) {
  return (
    <OwnerShell>
      <Suspense fallback={<div className="py-10 text-sm text-muted">Loading Owner Workspace…</div>}>
        {children}
      </Suspense>
    </OwnerShell>
  );
}
