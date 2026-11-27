/**
 * SYNTHETIC reference adapter: Tally collections read asynchronously through a paired Bridge device.
 * Demonstrates the local_connector shape Agent 2 needs:
 *  - no network access (no endpoints); all reads go through ctx.local, which only accepts declared read task kinds
 *  - fetchPage submits a read task (idempotent per page position), returns `pending` until the device answers,
 *    then returns the window's objects and a cursor for the next MasterID window
 * The host-side LocalConnectorClient for real Bridge devices is NOT part of this branch (see 12-agent-handoff.md).
 */
import { AuthorizationRequired, InvalidProviderResponse, RESEARCH_CONTRACT_VERSION, TransientProviderError, type AdapterContext, type DatasetDescriptor, type ResearchAdapter } from "../../contract";
import type { JsonValue } from "../../json";

const READ = "tally.read_collection";
const INFO = "tally.company_info";

const dataset = (key: string, objectType: string): DatasetDescriptor => ({
  key, label: key, objectTypes: [objectType],
  identity: { field: "GUID", semantics: "Tally object GUID, stable across edits", scope: "account" },
  pagination: { kind: "async_task", maxPageSize: 500, reportsTotal: true },
  history: { available: true, note: "the loaded company's books only" },
  incremental: { supported: false, note: "AlterID windows could be added; this reference uses full MasterID windows" },
  deletion: { semantics: "invisible", note: "deleted masters disappear" },
  listCompleteness: "detail", consistency: "none",
});

type Cursor = { task?: string; from: number };

async function waitTask(ctx: AdapterContext, taskId: string, polls = 50) {
  for (let i = 0; i < polls; i++) {
    const s = await ctx.local!.status(taskId);
    if (s.state === "done") return s.result;
    if (s.state === "failed") throw new TransientProviderError(`Bridge task failed: ${s.error ?? "unknown"}`);
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new TransientProviderError("Bridge task did not finish in time");
}

export const syntheticTallyBridge: ResearchAdapter = {
  manifest: {
    id: "example.tally-bridge",
    displayName: "Tally via Bridge (SYNTHETIC reference)",
    adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: true,
    kind: "local_connector",
    auth: { method: "local_device", requiredPermissions: [], readOnlyCredentials: "yes", credentialFields: ["device_id", "company_guid"], notes: "The paired device is chosen by the host; credentials only name it." },
    endpoints: [],
    localTasks: [READ, INFO],
    maxPendingMs: 10 * 60_000,
    rateLimit: { requestsPerSecond: 1000, maxRetries: 2, baseBackoffMs: 5 },
    capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: true },
    datasets: [dataset("ledgers", "ledger"), dataset("vouchers", "voucher")],
    sensitivePaths: ["PARTYGSTIN", "ADDRESS", "LEDGERPHONE", "EMAIL"],
    limitations: ["Synthetic reference only.", "Company must be loaded in Tally while the task runs."],
  },
  async validate(ctx) {
    if (!ctx.local) throw new AuthorizationRequired("no Bridge device is available for this connection");
    const { taskId } = await ctx.local.submit({ kind: INFO, idempotencyKey: `info:${ctx.credentials.company_guid}:${Date.now()}`, payload: { company_guid: ctx.credentials.company_guid } });
    const info = (await waitTask(ctx, taskId)) as any;
    if (info?.GUID !== ctx.credentials.company_guid) throw new AuthorizationRequired("loaded company differs from the requested company");
    return { externalAccountId: String(info.GUID), displayName: String(info.NAME), grantedPermissions: [] };
  },
  async discoverDatasets(ctx) {
    const { taskId } = await ctx.local!.submit({ kind: INFO, idempotencyKey: `discover:${ctx.connection.id}:${Date.now()}`, payload: { company_guid: ctx.credentials.company_guid } });
    const info = (await waitTask(ctx, taskId)) as any;
    return (info.CUSTOM_COLLECTIONS ?? []).map((c: string) => dataset(`custom_${c.toLowerCase()}`, "custom_object"));
  },
  async fetchPage(ctx, req) {
    if (!ctx.local) throw new AuthorizationRequired("no Bridge device is available for this connection");
    const c = (req.cursor ?? { from: 0 }) as Cursor;
    if (!c.task) {
      const collection = req.dataset.startsWith("custom_") ? req.dataset.slice(7).toUpperCase() : req.dataset.toUpperCase();
      const { taskId } = await ctx.local.submit({ kind: READ, idempotencyKey: req.positionKey, payload: { collection, from_master_id: c.from, window: req.pageSize } });
      return { records: [], nextCursor: { task: taskId, from: c.from } as unknown as JsonValue, pending: { retryAfterMs: 1000, reason: "Bridge read task submitted" } };
    }
    const s = await ctx.local.status(c.task);
    if (s.state === "queued" || s.state === "running") return { records: [], nextCursor: c as unknown as JsonValue, pending: { retryAfterMs: 1000, reason: `Bridge task ${s.state}` } };
    if (s.state === "failed") throw new TransientProviderError(`Bridge task failed: ${s.error ?? "unknown"}`);
    const r = s.result as any;
    if (!r || !Array.isArray(r.objects) || typeof r.total !== "number") throw new InvalidProviderResponse("Bridge result missing objects/total");
    return {
      records: r.objects.map((o: any) => ({ objectType: req.dataset === "ledgers" ? "ledger" : req.dataset === "vouchers" ? "voucher" : "custom_object", externalId: String(o.GUID), payload: o, completeness: "detail" as const })),
      nextCursor: r.next_master_id === null ? null : ({ from: r.next_master_id } as unknown as JsonValue),
      expectedTotal: r.total,
    };
  },
};
