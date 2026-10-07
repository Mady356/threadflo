import { ActivityView } from "@/components/bridge/views/ActivityView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { listJobs, type JobTab } from "@/lib/bridge/service";

const TABS = new Set<JobTab>(["all", "printing", "erp", "import", "export"]);

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab = TABS.has(raw as JobTab) ? (raw as JobTab) : "all";
  const ctx = await requireBridgeContext();
  const jobs = await listJobs(ctx, tab);
  return <ActivityView jobs={jobs} tab={tab} />;
}
