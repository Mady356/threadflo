import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOperatorUser } from "@/lib/observability/access";
import { LivingMapWorkspace } from "./workspace";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Living Map | Threadflo",
  robots: { index: false, follow: false },
};

export default async function Page() {
  if (!await requireOperatorUser()) notFound();
  return <LivingMapWorkspace />;
}
