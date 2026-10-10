"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { isPublicAuthPath } from "@/lib/auth/onboarding";
import "@/components/threadflo/threadflo.css";

/** Shared auth styling, without the main app's route guard or workspace boot. */
export function BridgeSurface({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return isPublicAuthPath(pathname)
    ? <div className="tf-app">{children}</div>
    : <>{children}</>;
}
