"use client";

import { useSatvaseekrExperience } from "@/components/os/useSatvaseekrExperience";

/** Renders analytics intelligence for owners; operational workspace for OS workers. */
export function ExperienceSectionGate({
  analytics,
  operational,
}: {
  analytics: React.ReactNode;
  operational: React.ReactNode;
}) {
  const { experience } = useSatvaseekrExperience();
  return experience === "analytics" ? <>{analytics}</> : <>{operational}</>;
}
