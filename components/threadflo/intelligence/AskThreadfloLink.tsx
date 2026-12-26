"use client";
import Link from "next/link";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
export function AskThreadfloLink({
  id,
  kind,
}: {
  id: string;
  kind: "purchase" | "product" | "job" | "sale";
}) {
  // Shown only when the server has Ask switched on (INTELLIGENCE_ASK_ENABLED=1).
  const bootstrap = useWorkspaceBootstrap();
  if (bootstrap.data?.flags?.ask !== true) return null;
  return (
    <Link
      className="tf-button"
      href={`/intelligence?record=${encodeURIComponent(id)}&kind=${kind}`}
    >
      Ask Threadflo
    </Link>
  );
}
