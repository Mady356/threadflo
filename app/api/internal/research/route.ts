import { NextResponse } from "next/server";
import { writeFileSync } from "node:fs";
import { requireResearcher, providerTransport, devIdentityAllowed } from "@/lib/research/access";
import { ResearchError } from "@/lib/research/contract";
import { enqueueRun, cancelRun, retryRun } from "@/lib/research/engine";
import { connectWithCredentials, beginOAuth, completeOAuth, disconnect, checkHealth, fetchProviderDocument, discoverDatasets } from "@/lib/research/connections";
import { computeProfile } from "@/lib/research/profile";
import { runComparison, type CompareConfig } from "@/lib/research/compare";
import { ingestFile } from "@/lib/research/files/ingest";
import * as svc from "@/lib/research/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const id = svc.assertUuid;
const num = (v: string | null) => (v ? Number(v) || undefined : undefined);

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

export async function GET(request: Request) {
  try {
    const { db, actor } = await requireResearcher();
    const q = new URL(request.url).searchParams;
    const op = q.get("op");
    const out = await (async () => {
      switch (op) {
        case "whoami": return { ...(await svc.whoami(db, actor)), devIdentity: devIdentityAllowed() };
        case "providers": return svc.providers();
        case "overview": return svc.tenantOverview(db, actor, id(q.get("tenant"), "tenant"));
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
        case "oauth_callback": {
          await completeOAuth(db, actor, { state: q.get("state") ?? "", code: q.get("code") ?? "" }, await providerTransport());
          return NextResponse.redirect(new URL("/internal/research?connected=1", request.url));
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
    const transport = await providerTransport();
    const out = await (async () => {
      switch (body.op) {
        case "connect": return connectWithCredentials(db, actor, { tenantId: id(body.tenant, "tenant"), provider: String(body.provider), credentials: body.credentials ?? {}, host: body.host ? String(body.host) : undefined }, transport);
        case "oauth_begin": return beginOAuth(db, actor, { tenantId: id(body.tenant, "tenant"), provider: String(body.provider), host: body.host ? String(body.host) : undefined, redirectUri: new URL("/api/internal/research?op=oauth_callback", request.url).toString() });
        case "discover": return discoverDatasets(db, actor, id(body.connection, "connection"), transport);
        case "disconnect": return disconnect(db, actor, id(body.connection, "connection"), transport);
        case "health": return checkHealth(db, actor, id(body.connection, "connection"), transport);
        case "import": return enqueueRun(db, actor, { connectionId: id(body.connection, "connection"), dataset: String(body.dataset), mode: body.mode, since: body.since || undefined, until: body.until || undefined, externalId: body.externalId || undefined });
        case "cancel": return cancelRun(db, actor, id(body.run, "run"));
        case "retry": return retryRun(db, actor, id(body.run, "run"));
        case "profile": return computeProfile(db, actor, id(body.dataset, "dataset"), { sampleLimit: body.sampleLimit ? Number(body.sampleLimit) : undefined });
        case "compare": return runComparison(db, actor, body.config as CompareConfig);
        case "fetch_document": return fetchProviderDocument(db, actor, id(body.record, "record"), transport);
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
    return NextResponse.json(out, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}
