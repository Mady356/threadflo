import { bridgeRoute } from "@/lib/bridge/routes";
import { getOverview, listDevices } from "@/lib/bridge/service";

/** Compact status for the main Threadflo app ("ERP status", print availability). */
export const GET = bridgeRoute(async (ctx) => {
  const [o, devices] = await Promise.all([getOverview(ctx), listDevices(ctx)]);
  return {
    online: o.bridgeOnline,
    connections: (o.erpConnections || []).map(connection => ({
      id: connection.id, name: connection.provider === 'tally' ? 'TallyPrime' : connection.provider === 'zoho_books' ? 'Zoho Books' : connection.name,
      provider: connection.provider, status: connection.status, statusLabel: connection.statusLabel,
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
