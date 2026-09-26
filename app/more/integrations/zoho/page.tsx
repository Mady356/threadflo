"use client";

import { AccountingSettings } from "@/components/threadflo/AccountingSettings";
import { Screen, Alert } from "@/components/threadflo/ui";
import { useOSAccess } from "@/components/os/useOSAccess";

export default function Page() {
  const access = useOSAccess();
  if (!access.functionAccess.includes("manage_permissions")) {
    return <Screen title="Accounting" back="/more" detail><Alert title="This area is hidden for your role" tone="watch" /></Screen>;
  }
  return <AccountingSettings />;
}
