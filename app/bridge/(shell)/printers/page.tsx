import { PrintersView } from "@/components/bridge/views/PrintersView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { listPrinters } from "@/lib/bridge/service";

export default async function PrintersPage() {
  const ctx = await requireBridgeContext();
  const data = await listPrinters(ctx);
  return <PrintersView ctx={ctx} {...data} />;
}
