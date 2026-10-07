import { bridgeRoute } from "@/lib/bridge/routes";
import { exportDiagnostics } from "@/lib/bridge/service";

export const GET = bridgeRoute(async (ctx) => {
  const data = await exportDiagnostics(ctx);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="threadflo-bridge-diagnostics-${stamp}.json"`,
      "cache-control": "no-store",
    },
  });
});
