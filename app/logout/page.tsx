"use client";

import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth";

export default function LogoutPage() {
  const started = useRef(false);
  const { signOut } = useAuth();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void signOut().finally(() => window.location.replace("/login"));
  }, [signOut]);

  return (
    <main className="grid min-h-screen place-items-center bg-paper px-4">
      <div className="flex items-center gap-3 rounded-2xl bg-card p-5 text-sm font-medium text-ink shadow-soft ring-1 ring-border">
        <Loader2 className="animate-spin text-sage" size={18} />
        Signing out...
      </div>
    </main>
  );
}
