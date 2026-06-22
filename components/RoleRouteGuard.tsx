"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { usePhase } from "@/lib/phase-context";
import { canAccessRoute, getDefaultRouteForRole } from "@/lib/persona";
import { useOSStore } from "@/lib/os-store";

export function RoleRouteGuard({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const { activeUser } = useOSStore();
  const { isInternalMode } = usePhase();
  const allowed = canAccessRoute(activeUser.role, pathname, isInternalMode);

  if (allowed) return <>{children}</>;

  const home = getDefaultRouteForRole(activeUser.role);

  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="font-display text-2xl text-ink">Not in your workspace</p>
      <p className="mt-2 text-sm text-ink/55">This area is not part of your role view.</p>
      <Link
        href={home}
        className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-full bg-sage px-5 text-sm font-black text-white"
      >
        <ArrowLeft size={16} /> Back to work
      </Link>
    </div>
  );
}
