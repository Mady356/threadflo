"use client";

import { Team } from "@/components/threadflo/Team";
import { Alert, Screen } from "@/components/threadflo/ui";
import { useOSAccess } from "@/components/os/useOSAccess";

export default function TeamPage() {
  const access = useOSAccess();
  if (!access.functionAccess.includes("manage_permissions")) {
    return <Screen title="Team" back="/more" detail><Alert title="This area is hidden for your role" tone="watch" /></Screen>;
  }
  return <Team />;
}
