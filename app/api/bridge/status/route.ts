import { bridgeRoute } from "@/lib/bridge/routes";
import { getOverview } from "@/lib/bridge/service";

/** Compact status for the main Threadflo app ("ERP status", print availability). */
export const GET = bridgeRoute(async (ctx) => {
  const o = await getOverview(ctx);
  return {
    online: o.bridgeOnline,
    serverTime: new Date().toISOString(),
    printers: o.printers,
    devices: o.devices,
    erp: o.primaryErp ? { name: o.primaryErp.name, status: o.primaryErp.status, label: o.primaryErp.statusLabel, lastSyncAt: o.primaryErp.lastSyncAt } : null,
    attention: o.attention,
  };
});
