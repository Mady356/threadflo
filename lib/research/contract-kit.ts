/**
 * Contract checks every research adapter must pass against its own fixture transport.
 * Usage (from a provider agent's test):
 *   const report = await runAdapterContract(myAdapter, { transport: myFixtureTransport, credentials: {...} });
 *   assert.deepEqual(report.failures, []);
 */
import { readFileSync } from "node:fs";
import { COMPLETENESS_RANK, validateAdapter, validateDataset, type Credentials, type LocalConnectorClient, type ResearchAdapter } from "./contract";
import { createGuardedHttp, validateConnectionHost, type Transport } from "./http";
import { canonicalJson } from "./json";

export interface ContractReport { adapter: string; checks: string[]; failures: string[] }

export async function runAdapterContract(adapter: ResearchAdapter, opts: {
  transport: Transport; credentials: Credentials; host?: string; local?: LocalConnectorClient; maxPages?: number; maxPendingPolls?: number; sourceFile?: string; documentRecord?: { dataset: string; externalId: string };
}): Promise<ContractReport> {
  const checks: string[] = [], failures: string[] = [];
  const check = async (name: string, fn: () => Promise<void> | void) => {
    try { await fn(); checks.push(name); } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
  };
  const m = adapter.manifest;
  await check("adapter is valid (declared capabilities match implemented methods)", () => { const p = validateAdapter(adapter); if (p.length) throw new Error(p.join("; ")); });
  let host: string | null = null;
  await check("connection host validates against the declared pattern", () => { host = validateConnectionHost(m, opts.host); });
  const http = createGuardedHttp(m, opts.transport, { connectionHost: host });
  const ctx = { connection: { id: "contract", tenantId: "contract", externalAccountId: "contract", host }, credentials: opts.credentials, http, local: opts.local };

  if (opts.sourceFile) await check("adapter source uses only ctx.http / ctx.local", () => {
    const src = readFileSync(opts.sourceFile!, "utf8");
    if (/\bfetch\s*\(|node:(https?|net|tls|dgram|child_process|fs)|from\s+["'](https?|axios|undici|node-fetch|pg|@supabase\/[^"']+)["']|XMLHttpRequest|@\/lib\/(bridge|supabase|integrations)/.test(src)) throw new Error("adapters may not perform I/O except through ctx.http and ctx.local");
  });
  let account = "";
  await check("validate returns an account identity", async () => {
    const id = await adapter.validate(ctx);
    if (!id.externalAccountId) throw new Error("empty externalAccountId");
    if (m.connectionHost && id.accountHost?.toLowerCase() !== host) throw new Error("accountHost must equal the connection host");
    account = id.externalAccountId;
  });
  let datasets = m.datasets;
  if (adapter.discoverDatasets) await check("discovered datasets are valid", async () => {
    const found = await adapter.discoverDatasets!(ctx);
    for (const d of found) { const p = validateDataset(d); if (p.length) throw new Error(p.join("; ")); }
    datasets = [...datasets, ...found];
  });
  for (const d of datasets) {
    await check(`${d.key}: full collection pages are well formed and terminate`, async () => {
      let cursor: unknown = null, polls = 0;
      const seen = new Set<string>();
      for (let i = 0; i < (opts.maxPages ?? 50); i++) {
        const page = await adapter.fetchPage({ ...ctx, connection: { ...ctx.connection, externalAccountId: account } }, { dataset: d.key, mode: "full", cursor: cursor as any, pageSize: Math.min(d.pagination.maxPageSize, 50), positionKey: `contract:${d.key}:${i}` });
        if (!Array.isArray(page.records) || page.nextCursor === undefined) throw new Error("invalid page shape");
        if (page.pending) {
          if (page.records.length || page.nextCursor === null) throw new Error("pending pages must have no records and a resumable cursor");
          if (++polls > (opts.maxPendingPolls ?? 20)) throw new Error("still pending after the poll budget");
          cursor = page.nextCursor; i--; continue;
        }
        for (const r of page.records) {
          if (!d.objectTypes.includes(r.objectType)) throw new Error(`undeclared objectType ${r.objectType}`);
          if (!r.externalId || typeof r.externalId !== "string") throw new Error("externalId must be a non-empty string");
          if (!(r.completeness in COMPLETENESS_RANK)) throw new Error("invalid completeness");
          canonicalJson(r.payload);
        }
        if (d.pagination.reportsTotal && page.expectedTotal === undefined && page.nextCursor === null) throw new Error("manifest says reportsTotal but no expectedTotal");
        if (page.nextCursor === null) return;
        const h = canonicalJson(page.nextCursor);
        if (seen.has(h)) throw new Error("cursor repeated");
        seen.add(h);
        cursor = page.nextCursor;
      }
      throw new Error(`did not terminate within ${opts.maxPages ?? 50} pages`);
    });
  }
  if (adapter.fetchDocument && opts.documentRecord) await check("documents are returned as exact bytes", async () => {
    const doc = await adapter.fetchDocument!(ctx, opts.documentRecord!);
    if (doc && !(doc.bytes instanceof Uint8Array)) throw new Error("document bytes must be a Uint8Array");
  });
  return { adapter: m.id, checks, failures };
}
