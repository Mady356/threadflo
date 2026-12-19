import { notFound } from "next/navigation";
import { DecisionView } from "@/components/intelligence-external/DecisionCases";
import { externalIntelligenceOperator } from "@/lib/server/external-intelligence/access";
import { decisionCase } from "@/lib/server/external-intelligence/decisions";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  if (!await externalIntelligenceOperator()) notFound();
  const found = decisionCase((await params).slug);
  if (!found) notFound();
  return <DecisionView c={found.case} problems={found.problems} note={found.pack.evidence_note} />;
}
