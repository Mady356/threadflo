import { redirect } from "next/navigation";
import { AddPrinterView } from "@/components/bridge/views/AddPrinterView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { listPrinters } from "@/lib/bridge/service";

export default async function AddPrinterPage() {
  const ctx = await requireBridgeContext();
  if (!ctx.canManage) redirect("/printers");
  const { devices, locations, printers } = await listPrinters(ctx);
  return <AddPrinterView devices={devices} locations={locations} printers={printers} />;
}
