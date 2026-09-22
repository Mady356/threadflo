"use client";

import type { ReactNode } from "react";
import { OwnerBottomNav } from "@/components/owner/OwnerBottomNav";
import { useWorkerFormMode } from "@/lib/worker-form-mode";

export function OwnerShell({ children }: { children: ReactNode }) {
  const { isPhoneMode, hydrated } = useWorkerFormMode();
  const phone = hydrated && isPhoneMode;

  return (
    <div className={phone ? "min-h-screen bg-[#f7f3ea] pb-28 pt-14" : "min-h-0"}>
      <div className={phone ? "mx-auto w-full max-w-lg px-4 py-4" : "mx-auto w-full max-w-[1480px]"}>
        {children}
      </div>
      {phone ? <OwnerBottomNav /> : null}
    </div>
  );
}
