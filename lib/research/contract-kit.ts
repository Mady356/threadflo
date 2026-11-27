/**
 * Contract checks every research adapter must pass against its own fixture transport.
 * Usage (from a provider agent's test):
 *   const report = await runAdapterContract(myAdapter, { transport: myFixtureTransport, credentials: {...} });
 *   assert.deepEqual(report.failures, []);
 */
import { readFileSync } from "node:fs";
import { COMPLETENESS_RANK, validateManifest, type Credentials, type ResearchAdapter } from "./contract";
import { createGuardedHttp, type Transport } from "./http";
import { canonicalJson } from "./json";

export interface ContractReport { adapter: string; checks: string[]; failures: string[] }

export async function runAdapterContract(adapter: ResearchAdapter, opts: { transport: Transport; credentials: Credentials; maxPages?: number; sourceFile?: string }): Promise<ContractReport> {
  const checks: string[] = [], failures: string[] = [];
  const check = async (name: string, fn: () => Promise<void> | void) => {
    try { await fn(); checks.push(name); } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
  };
  const methods: string[] = [];
  const recording: Transport = async (req, limits) => { methods.push(`${req.method} ${new URL(req.url).pathname}`); return opts.transport(req, limits); };
  const http = createGuardedHttp(adapter.manifest, recording);
  const ctx = { connection: { id: "contract", tenantId: "contract", externalAccountId: "contract" }, credentials: opts.credentials, http };
  const m = adapter.manifest;

  await check("manifest is valid", () => { const p = validateManifest(m); if (p.length) throw new Error(p.join("; ")); });
  await check("declared capabilities match implemented methods", () => {
    if (m.capabilities.fetchRecord !== !!adapter.fetchRecord) throw new Error("fetchRecord capability mismatch");
    if (m.capabilities.documents !== !!adapter.fetchDocument && m.kind !== "file") throw new Error("documents capability mismatch");
    if (m.capabilities.oauth !== !!adapter.oauth) throw new Error("oauth capability mismatch");
    if (m.capabilities.revoke !== !!adapter.revoke) throw new Error("revoke capability mismatch");
    if (m.capabilities.health !== !!adapter.health) throw new Error("health capability mismatch");
  });
  if (opts.sourceFile) await check("adapter source uses only ctx.http", () => {
    const src = readFileSync(opts.sourceFile!, "utf8");
    if (/\bfetch\s*\(|node:https?|from\s+["'](https?|axios|undici|node-fetch)["']|XMLHttpRequest/.test(src)) throw new Error("adapter must not perform network I/O except through ctx.http");
  });
  let account = "";
  await check("validate returns an account identity", async () => {
    const id = await adapter.validate(ctx);
    if (!id.externalAccountId) throw new Error("empty externalAccountId");
    account = id.externalAccountId;
  });
  for (const d of m.datasets) {
    await check(`${d.key}: full collection pages are well formed and terminate`, async () => {
      let cursor: unknown = null;
      const seen = new Set<string>(), ids = new Set<string>();
      for (let i = 0; i < (opts.maxPages ?? 50); i++) {
        const page = await adapter.fetchPage({ ...ctx, connection: { ...ctx.connection, externalAccountId: account } }, { dataset: d.key, mode: "full", cursor: cursor as any, pageSize: Math.min(d.pagination.maxPageSize, 50) });
        if (!Array.isArray(page.records) || page.nextCursor === undefined) throw new Error("invalid page shape");
        for (const r of page.records) {
          if (!d.objectTypes.includes(r.objectType)) throw new Error(`undeclared objectType ${r.objectType}`);
          if (!r.externalId || typeof r.externalId !== "string") throw new Error("externalId must be a non-empty string");
          if (!(r.completeness in COMPLETENESS_RANK)) throw new Error("invalid completeness");
          canonicalJson(r.payload);
          ids.add(`${r.objectType}:${r.externalId}`);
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
    if (!d.incremental.supported) await check(`${d.key}: no incremental claim`, () => undefined);
  }
  await check("all requests were reads or declared auth/read endpoints", () => {
    const bad = methods.filter((x) => !x.startsWith("GET ") && !x.startsWith("HEAD ") && !(m.authEndpoints ?? []).concat(m.readPostEndpoints ?? []).some((e) => x === `POST ${e.path}`));
    if (bad.length) throw new Error(bad.join(", "));
  });
  return { adapter: m.id, checks, failures };
}
