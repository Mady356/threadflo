import { NextResponse } from "next/server";
import { writeFileSync } from "node:fs";
import { requireResearcher, devIdentityAllowed } from "@/lib/research/access";
import { ResearchError } from "@/lib/research/contract";
import { enqueueRun, cancelRun, retryRun } from "@/lib/research/engine";
import { requestConnect, beginOAuth, completeOAuth, disconnect, requestHealth, requestDocument, requestDiscovery, awaitOperation, operationStatus, listOAuthAccounts, requestOAuthAccountSelection } from "@/lib/research/connections";
import { computeProfile } from "@/lib/research/profile";
import { runComparison, type CompareConfig } from "@/lib/research/compare";
import { ingestFile } from "@/lib/research/files/ingest";
import * as svc from "@/lib/research/service";
import { fixtureTesting } from "@/lib/research/gate";
import { getAdapter } from "@/lib/research/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const id = svc.assertUuid;
const num = (v: string | null) => (v ? Number(v) || undefined : undefined);

/** Provider work runs in the worker. Wait briefly for it; otherwise answer 202 with the operation to poll. */
async function viaWorker(db: Parameters<typeof awaitOperation>[0], actor: string, queued: Promise<{ operation: string; status: string }>) {
  const { operation } = await queued;
  const result = await awaitOperation(db, actor, operation);
  return result === null ? NextResponse.json({ operation, status: "queued" }, { status: 202, headers: NO_STORE }) : result;
}

function fail(e: unknown) {
  if (e instanceof ResearchError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status, headers: NO_STORE });
  // Never echo internal errors: they can carry SQL or provider details.
  console.error("[research] request failed", (e as Error)?.name);
  return NextResponse.json({ error: "Research request failed", code: "internal" }, { status: 500, headers: NO_STORE });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new ResearchError("Cross-origin request refused", "bad_origin", 403);
}

function configuredCallback(expectedPath: string): URL {
  try {
    const url = new URL(process.env.RESEARCH_OAUTH_CALLBACK_URL ?? "");
    if (url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname === expectedPath) return url;
  } catch { /* invalid or missing configuration */ }
  throw new ResearchError("Research OAuth callback is not configured", "provider_not_configured", 503);
}

export async function GET(request: Request) {
  try {
    const { db, actor } = await requireResearcher();
    const q = new URL(request.url).searchParams;
    const op = q.get("op");
    const out = await (async () => {
      switch (op) {
        case "whoami": return { ...(await svc.whoami(db, actor)), devIdentity: devIdentityAllowed() };
        case "providers": return svc.providers();
        case "oauth_accounts": return listOAuthAccounts(db, actor, id(q.get("tenant"), "tenant"));
        case "overview": return svc.tenantOverview(db, actor, id(q.get("tenant"), "tenant"));
        case "collector": return { available: await svc.collectorAvailable(db, actor, id(q.get("tenant"), "tenant")) };
        case "records": return svc.listRecords(db, actor, id(q.get("dataset"), "dataset"), { search: q.get("search") ?? undefined, state: q.get("state") ?? undefined, page: num(q.get("page")), pageSize: num(q.get("pageSize")) });
        case "version": return svc.versionDetail(db, actor, id(q.get("version"), "version"), { unmask: q.get("unmask") === "1" });
        case "record": return svc.recordDetail(db, actor, id(q.get("record"), "record"), { unmask: q.get("unmask") === "1" });
        case "profiles": return svc.listProfiles(db, actor, id(q.get("dataset"), "dataset"));
        case "comparisons": return svc.listComparisons(db, actor, id(q.get("tenant"), "tenant"));
        case "comparison": return svc.comparisonDetail(db, actor, id(q.get("comparison"), "comparison"), { category: q.get("category") ?? undefined, page: num(q.get("page")) });
        case "documents": return svc.listDocuments(db, actor, id(q.get("tenant"), "tenant"));
        case "audit": return svc.auditLog(db, actor, id(q.get("tenant"), "tenant"));
        case "export": {
          const r = await svc.exportReport(db, actor, id(q.get("tenant"), "tenant"), q.get("format") === "csv" ? "csv" : "json");
          return new NextResponse(r.body, { headers: { ...NO_STORE, "Content-Type": r.contentType, "Content-Disposition": `attachment; filename="research-report.${q.get("format") === "csv" ? "csv" : "json"}"` } });
        }
        case "operation": {
          const o = await operationStatus(db, actor, id(q.get("id"), "operation"));
          return { id: o.id, kind: o.kind, status: o.status, result: o.result, error: o.error, code: o.error_code };
        }
        case "oauth_callback": {
          const { operation } = await completeOAuth(db, actor, { state: q.get("state") ?? "", code: q.get("code") ?? "", callbackQuery: new URL(request.url).search.slice(1) });
          const done = await awaitOperation(db, actor, operation);
          return NextResponse.redirect(new URL(done === null ? `/internal/research?pending=${operation}` : "/internal/research?connected=1", request.url));
        }
        default: throw new ResearchError("Unknown operation", "invalid", 400);
      }
    })();
    return out instanceof Response ? out : NextResponse.json(out, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const { db, actor } = await requireResearcher();
    const type = request.headers.get("content-type") || "";
    if (type.startsWith("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new ResearchError("file is required", "invalid", 422);
      if (file.size > 25 * 1024 * 1024) throw new ResearchError("file too large", "too_large", 413);
      const res = await ingestFile(db, actor, { tenantId: id(form.get("tenant"), "tenant"), filename: file.name, bytes: Buffer.from(await file.arrayBuffer()), declaredMediaType: file.type });
      return NextResponse.json(res, { headers: NO_STORE });
    }
    const body = await request.json().catch(() => ({}));
    const out = await (async () => {
      switch (body.op) {
        case "connect": return viaWorker(db, actor, requestConnect(db, actor, { tenantId: id(body.tenant, "tenant"), provider: String(body.provider), credentials: body.credentials ?? {}, host: body.host ? String(body.host) : undefined }));
        case "oauth_select": return viaWorker(db, actor, requestOAuthAccountSelection(db, actor, id(body.selection, "selection"), id(body.choice, "choice")));
        case "oauth_begin": {
          const provider = String(body.provider);
          const adapter = getAdapter(provider);
          const tenantId = id(body.tenant, "tenant");
          const host = body.host ? String(body.host) : undefined;
          const connectionId = body.connection ? id(body.connection, "connection") : undefined;
          const path = "/api/internal/research/oauth/callback";
          if (adapter.manifest.synthetic && !devIdentityAllowed()) throw new ResearchError("Synthetic consent requires local research development", "fixture_only", 403);
          if (adapter.manifest.synthetic)
            return beginOAuth(db, actor, { tenantId, provider, host, connectionId, redirectUri: new URL("/api/internal/research?op=oauth_callback", request.url).href });
          const fixture = fixtureTesting();
          const localRedirect = new URL(path, request.url);
          if (fixture && (!devIdentityAllowed() || process.env.RESEARCH_SIMULATORS !== "1" ||
              !["localhost", "127.0.0.1", "[::1]"].includes(localRedirect.hostname)))
            throw new ResearchError("Local provider consent simulation is unavailable", "fixture_only", 403);
          const redirectUri = fixture ? localRedirect : configuredCallback(path);
          const consent = await beginOAuth(db, actor, { tenantId, provider, host, connectionId, redirectUri: redirectUri.href });
          if (!fixture) return consent;
          const { fixtureConsent } = await import("@/scripts/research/fixture-config");
          const url = fixtureConsent(provider, consent.state, redirectUri.href, host?.toLowerCase());
          if (!url) throw new ResearchError("Choose a supported fixture merchant host", "invalid_fixture_host", 422);
          return { url, simulated: true };
        }
        case "discover": return viaWorker(db, actor, requestDiscovery(db, actor, id(body.connection, "connection")));
        case "disconnect": return disconnect(db, actor, id(body.connection, "connection"));
        case "health": return viaWorker(db, actor, requestHealth(db, actor, id(body.connection, "connection")));
        case "import": return enqueueRun(db, actor, { connectionId: id(body.connection, "connection"), dataset: String(body.dataset), mode: body.mode, since: body.since || undefined, until: body.until || undefined, externalId: body.externalId || undefined });
        case "cancel": return cancelRun(db, actor, id(body.run, "run"));
        case "retry": return retryRun(db, actor, id(body.run, "run"));
        case "profile": return computeProfile(db, actor, id(body.dataset, "dataset"), { sampleLimit: body.sampleLimit ? Number(body.sampleLimit) : undefined });
        case "compare": return runComparison(db, actor, body.config as CompareConfig);
        case "fetch_document": return viaWorker(db, actor, requestDocument(db, actor, id(body.record, "record")));
        case "purge": return svc.purge(db, actor, id(body.tenant, "tenant"), body.connection ? id(body.connection, "connection") : undefined);
        case "dev_faults": {
          // Local development only: drive simulator failures to exercise recovery from the UI.
          if (!devIdentityAllowed() || !process.env.RESEARCH_DEV_FAULTS_FILE) throw new ResearchError("Not found", "disabled", 404);
          writeFileSync(process.env.RESEARCH_DEV_FAULTS_FILE, JSON.stringify({ ...body.faults, at: Date.now() }));
          return { ok: true };
        }
        default: throw new ResearchError("Unknown operation", "invalid", 400);
      }
    })();
    return out instanceof Response ? out : NextResponse.json(out, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}
