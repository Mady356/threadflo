import { notFound } from "next/navigation";
import { DecisionList } from "@/components/intelligence-external/DecisionCases";
import { externalIntelligenceOperator } from "@/lib/server/external-intelligence/access";
import { decisionPack } from "@/lib/server/external-intelligence/decisions";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (!await externalIntelligenceOperator()) notFound();
  return <DecisionList pack={decisionPack()} />;
}
