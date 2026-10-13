import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { canUseBridgePreview } from "@/lib/bridge/preview";
import { getBridgeContext } from "@/lib/bridge/context";
import "@/components/bridge/bridge.css";

export const dynamic = "force-dynamic";

/**
 * print.threadflo.in root. Middleware rewrites the Bridge host to /bridge/*
 * and has already sent signed-out visitors to /login (the same Threadflo
 * sign-in as the main app). First-time setup (/setup) renders without the
 * shell; everything else lives in the (shell) route group.
 */
export default async function BridgeRootLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getBridgeContext();
  if (!ctx) {
    const path = (await headers()).get("x-bridge-path") || "/";
    redirect(`/login?next=${encodeURIComponent(path)}`);
  }
  if (!canUseBridgePreview(ctx.userId)) notFound();
  return children;
}
