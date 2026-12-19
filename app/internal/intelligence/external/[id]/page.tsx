import { notFound } from "next/navigation";
import { ReviewScreen } from "@/components/intelligence-external/ReviewScreen";
import { externalIntelligenceOperator } from "@/lib/server/external-intelligence/access";
import { ExternalIntelligenceError, investigationView } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!await externalIntelligenceOperator()) notFound();
  try {
    return <ReviewScreen view={await investigationView((await params).id)} />;
  } catch (e) {
    if (e instanceof ExternalIntelligenceError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  }
}
