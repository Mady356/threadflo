import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { engineeringGoalId, requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { EngineeringWorkspace } from "./engineering-workspace";
import { EngineeringGoals } from "./workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Engineering Goals | Threadflo", robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ mode?: string; id?: string; originKind?: string; originId?: string; days?: string }> }) {
  if (!await requireEngineeringFounder()) notFound();
  const query = await searchParams;
  if (query.mode === "restricted") return <EngineeringGoals />;
  const initialId = typeof query.id === "string" && engineeringGoalId.test(query.id) ? query.id : null;
  const initialOrigin = typeof query.originId === "string" && query.originKind === "finding" && /^TF-[A-Z]?\d{2}$/.test(query.originId)
    ? { kind: "finding" as const, id: query.originId }
    : typeof query.originId === "string" && query.originKind === "investigation" && /^ENG-\d{3}$/.test(query.originId)
      ? { kind: "investigation" as const, id: query.originId } : null;
  const observationDays = query.days === "1" ? 1 : query.days === "30" ? 30 : 7;
  return <EngineeringWorkspace initialId={initialId} initialOrigin={initialOrigin} observationDays={observationDays} />;
}
