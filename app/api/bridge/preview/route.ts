import { NextResponse } from "next/server";
import { getBridgeContext } from "@/lib/bridge/context";
import { canUseBridgePreview } from "@/lib/bridge/preview";
import { listPrinters, listJobs, listErpConnections } from "@/lib/bridge/service";
export async function GET() {
  const ctx = await getBridgeContext();
  if (!ctx || !canUseBridgePreview(ctx.userId)) return new NextResponse(null, { status: 404 });
  const [printers, jobs, erp] = await Promise.all([listPrinters(ctx), listJobs(ctx, "printing", 100), listErpConnections(ctx)]);
  return NextResponse.json({ printers: printers.printers, jobs, connections: erp.connections }, { headers: { "Cache-Control": "no-store" } });
}
