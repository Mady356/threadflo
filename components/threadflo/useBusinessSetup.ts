"use client";
import { useCallback, useEffect, useState } from "react";
import { useOSAccess } from "@/components/os/useOSAccess";
import { googleSignInOn } from "@/lib/auth/google";
import type { BusinessSetup } from "@/lib/onboarding/setup";

export type SetupFacts = { setup: BusinessSetup | null; people: number; waiting: number; asking: number };

/** Who is asking to join, and what is left to set up. Only owners and people with full access are told. */
export function useBusinessSetup() {
  const { role } = useOSAccess(), allowed = googleSignInOn() && ["owner", "admin"].includes(role);
  const [facts, setFacts] = useState<SetupFacts | null>(null), [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/workspace/setup", { cache: "no-store" }), body = await response.json();
      if (!response.ok) throw Error(body.error);
      setFacts(body);
    } catch (reason) { setError((reason as Error).message || "Setup is unavailable. Try again."); }
  }, []);
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);
  return { allowed, facts, error, load };
}
