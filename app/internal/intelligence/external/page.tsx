import { notFound } from "next/navigation";
import { InvestigationList } from "@/components/intelligence-external/InvestigationList";
import { externalIntelligenceOperator } from "@/lib/server/external-intelligence/access";
import { listInvestigations, listMerchants } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (!await externalIntelligenceOperator()) notFound();
  const [investigations, merchants] = await Promise.all([listInvestigations(), listMerchants()]);
  return <InvestigationList investigations={investigations} merchants={merchants} />;
}
