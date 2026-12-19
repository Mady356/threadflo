import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOperatorUser } from "@/lib/observability/access";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { pwaEnvironment } from "@/lib/pwa-release";
import { ControlRoom } from "./control-room";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Control Room | Threadflo",
  robots: { index: false, follow: false },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ finding?: string; investigation?: string }> }) {
  const operator = await requireOperatorUser();
  if (!operator) notFound();
  const query = await searchParams;
  const initial = typeof query.finding === "string" && /^TF-[A-Z]?\d{2}$/.test(query.finding) ? { kind: "finding" as const, id: query.finding }
    : typeof query.investigation === "string" && /^ENG-\d{3}$/.test(query.investigation) ? { kind: "investigation" as const, id: query.investigation }
    : null;
  return <ControlRoom environment={pwaEnvironment} engineeringGoals={Boolean(await requireEngineeringFounder(operator))} initial={initial} />;
}
