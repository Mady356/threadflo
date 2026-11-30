import { notFound } from "next/navigation";
import { ResearchExplorer } from "@/components/research/ResearchExplorer";

export const dynamic = "force-dynamic";

/** Internal research tool. Hidden unless explicitly enabled; data access is enforced by the API and research database. */
export default function Page() {
  if (process.env.RESEARCH_EXPLORER_ENABLED !== "1") notFound();
  return <ResearchExplorer />;
}
