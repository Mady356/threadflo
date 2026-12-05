import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { EngineeringPlans } from "./workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Policy Goals | Threadflo", robots: { index: false, follow: false } };

export default async function Page() {
  if (!await requireEngineeringFounder()) notFound();
  return <EngineeringPlans />;
}
