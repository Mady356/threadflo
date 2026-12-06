"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PerformanceBoundary, PerformanceDiagnostics } from "@/components/PerformanceDiagnostics";
import { PWAClient } from "@/components/pwa/PWAClient";
import { ThreadfloShell } from "@/components/threadflo/Shell";
import { AuthProvider } from "@/lib/auth";
import { OSStoreProvider } from "@/lib/os-store-provider";
import { PhaseProvider } from "@/lib/phase-context";
import { WorkspaceBootstrapProvider } from "@/lib/workspace-bootstrap";

export function AppShell({ children, environment, releaseId }: {
  children: ReactNode;
  environment: "production" | "staging" | "local";
  releaseId: string;
}) {
  const pathname = usePathname();
  // The page and API verify operator access on the server without merchant-session bootstrap.
  if (pathname === "/internal/control-room" || pathname === "/internal/control-room/map" ||
      pathname === "/internal/control-room/goals" || pathname === "/internal/control-room/goals/plans") return children;

  return <>
    <PerformanceDiagnostics />
    <AuthProvider>
      <PWAClient releaseId={releaseId}>
        <WorkspaceBootstrapProvider>
          <PhaseProvider>
            <OSStoreProvider>
              <PerformanceBoundary>
                <ThreadfloShell environment={environment}>{children}</ThreadfloShell>
              </PerformanceBoundary>
            </OSStoreProvider>
          </PhaseProvider>
        </WorkspaceBootstrapProvider>
      </PWAClient>
    </AuthProvider>
  </>;
}
