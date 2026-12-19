import { bridgeRoute } from "@/lib/bridge/routes";
import { connectionScope } from "@/lib/bridge/connection-scope";
import { getBridgeStore } from "@/lib/bridge/store";
import type { ErpConnectionRow } from "@/lib/bridge/types";
import { readZohoStatus } from "@/lib/bridge/zoho/connection-status";
import { getOverview, listDevices } from "@/lib/bridge/service";

/** Compact status for the main Threadflo app ("ERP status", print availability). */
export const GET = bridgeRoute(async (ctx) => {
  const [o, devices, zoho, tallySync] = await Promise.all([
    getOverview(ctx, true),
    listDevices(ctx),
    ctx.canManage ? readZohoStatus(ctx.businessId).catch(() => null) : null,
    readTallySync(ctx.businessId).catch(() => new Map<string, string>()),
  ]);
  return {
    online: o.bridgeOnline,
    zoho,
    connections: (o.erpConnections || []).map(connection => ({
      id: connection.id, name: connection.provider === 'tally' ? 'TallyPrime' : connection.provider === 'zoho_books' ? 'Zoho Books' : connection.name,
      provider: connection.provider, status: connection.status, statusLabel: connection.statusLabel, syncLabel: tallySync.get(connection.id) || null,
      company: typeof connection.config.company === 'string' ? connection.config.company : null, deviceName: connection.deviceName,
    })),
    serverTime: new Date().toISOString(),
    printers: o.printers,
    devices: o.devices,
    erp: o.primaryErp ? { name: o.primaryErp.name, status: o.primaryErp.status, label: o.primaryErp.statusLabel, lastSyncAt: o.primaryErp.lastSyncAt } : null,
    attention: o.attention,
    canManage: ctx.canManage,
    deviceDetails: devices.devices.map(device => ({id:device.id,name:device.name,osLabel:device.osLabel,online:device.online,lastSeenAt:device.lastSeenAt})),
    company: o.primaryErp ? {name:o.primaryErp.name,facts:o.primaryErp.facts,deviceName:o.primaryErp.deviceName,error:o.primaryErp.error} : null,
    jobs: o.jobs,
    failures: o.failures.map(job => ({id:job.id,title:job.title,status:job.status,error:job.error})),
  };
});


async function readTallySync(businessId: string) {
  const store = getBridgeStore();
  const [connections, settings] = await Promise.all([
    store.select<ErpConnectionRow>("erp_connections", { business_id: businessId, provider: "tally", disconnected_at: null }, { columns: "id,provider,connection_mode,device_id,config" }),
    store.select<{ connection_id: string; connection_scope: string; enabled: boolean }>("bridge_automation", { business_id: businessId }, { columns: "connection_id,connection_scope,enabled" }),
  ]);
  const states = new Map<string, string>();
  for (const connection of connections) {
    const setting = settings.find((row) => row.connection_id === connection.id && row.connection_scope === connectionScope(connection));
    states.set(connection.id, setting?.enabled ? "Sync enabled" : setting ? "Sync paused" : "Setup incomplete");
  }
  return states;
}
