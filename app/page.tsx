"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { getDefaultRouteForRole } from "@/lib/persona";
import { useOSStore } from "@/lib/os-store";
import { openingBrandMessage } from "@/lib/branding";

export default function HomePage() {
  const router = useRouter();
  const auth = useAuth();
  const { activeUser } = useOSStore();
  const role = auth.user?.role || activeUser.role;

  useEffect(() => {
    if (auth.status === "loading") return;
    if (auth.status === "unauthenticated" || auth.status === "session_expired") {
      router.replace("/login?next=%2F");
      return;
    }
    router.replace(getDefaultRouteForRole(role));
  }, [auth.status, role, router]);

  return (
    <div className="grid min-h-[50vh] place-items-center">
      <div className="flex items-center gap-3 rounded-xl bg-card px-4 py-3 text-sm font-medium text-muted ring-1 ring-border/80">
        <Loader2 className="animate-spin text-sage" size={17} />
        {openingBrandMessage()}
      </div>
    </div>
  );
}
