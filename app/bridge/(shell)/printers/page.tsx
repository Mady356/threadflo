import { PrintersView } from "@/components/bridge/views/PrintersView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getSettings, listJobs, listPrinters } from "@/lib/bridge/service";

export default async function PrintersPage() {
  const ctx = await requireBridgeContext();
  const [data, jobs, settings] = await Promise.all([listPrinters(ctx), listJobs(ctx, "printing", 30), getSettings(ctx.businessId)]);
  return <PrintersView ctx={ctx} {...data} jobs={jobs} defaultPrinterId={settings.defaultPrinters.productLabels} paper={settings.productLabelPaper} />;
}
