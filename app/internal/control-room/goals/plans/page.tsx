import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { EngineeringPlans } from "./workspace";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Policy Goals | Threadflo", robots: { index: false, follow: false } };

export default async function Page() {
  if (!await requireEngineeringFounder()) notFound();
  return <EngineeringPlans />;
}
