import { AuthError } from "@/lib/server/auth";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";
import { creativeContext } from "@/lib/server/intelligence-creative";
import { assertProductContext, readProductEvidence } from "@/lib/server/intelligence-product";
import { uuid } from "@/lib/server/intelligence-workspace";
import { creativeRecipe } from "@/lib/intelligence/creative/recipe";
import { artifactFor, changeProject, createProject, CreativeError, projectDetails, projectFor } from "@/lib/intelligence/creative/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
function fail(error: unknown) {
  if (error instanceof AuthError || error instanceof CreativeError || error instanceof VisionError) return json({ error: error.message },error.status);
  console.error("[creative] request failed", (error as Error)?.name);
  return json({ error: "Creative workspace unavailable. Check local setup and try again." }, 503);
}

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const { db, actor, owner } = await creativeContext(uuid(q.get("branch")));
    if (q.has("product") && !q.has("project")) {
      const { bundle } = await readProductEvidence(actor, owner.branch, uuid(q.get("product")), q.has("profile") ? uuid(q.get("profile")) : undefined);
      return json({ evidence: bundle, fixture: true });
    }
    if (!q.has("project")) {
      const { rows } = await db.query(`select id,product,created_at from intelligence_creative.projects
        where business=$1 and actor=$2 and branch=$3 order by created_at desc limit 50`, [owner.businessId,owner.userId,owner.branch]);
      const projects = [];
      for (const row of rows) {
        try { await assertProductContext(actor,owner.branch,row.product); projects.push(row); }
        catch (error) { if (!(error instanceof AuthError) || ![403,404].includes(error.status)) throw error; }
      }
      return json({ projects });
    }
    const id = uuid(q.get("project"));
    const project = await projectFor(db, owner, id);
    await assertProductContext(actor, owner.branch, project.product, project.evidence.profile?.id);
    if (q.has("artifact")) {
      const artifact = await artifactFor(db, id, uuid(q.get("artifact")));
      const extension = artifact.mime === "video/mp4" ? "mp4" : artifact.mime.slice(6);
      return new Response(new Uint8Array(artifact.bytes), { headers: { ...headers, "content-type": artifact.mime,
        "content-disposition": `${q.get("download") === "1" ? "attachment" : "inline"}; filename="threadflo-${artifact.kind}.${extension}"` } });
    }
    return json(await projectDetails(db, owner, id));
  } catch (error) { return fail(error); }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin)
      throw new CreativeError("Request origin is not allowed.", 403);
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await (await boundedBody(request, 15_000_000)).formData();
      const { db, actor, owner } = await creativeContext(uuid(form.get("branch")));
      if (form.get("approved") !== "on") throw new CreativeError("Confirm the references and copy are approved for this project.");
      const { bundle } = await readProductEvidence(actor, owner.branch, uuid(form.get("product")),
        form.get("profile") ? uuid(form.get("profile")) : undefined);
      let recipe;
      try { recipe = creativeRecipe(Object.fromEntries(form)); }
      catch (error) { throw new CreativeError((error as Error).message); }
      const photos = form.getAll("photos");
      const logo = form.get("logo");
      const uploads = [];
      for (const file of photos) {
        if (!(file instanceof File)) throw new CreativeError("Choose a product image.");
        uploads.push({ kind: "photo" as const, name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
      }
      if (logo instanceof File && logo.size) uploads.push({ kind: "logo" as const, name: logo.name, bytes: Buffer.from(await logo.arrayBuffer()) });
      const id = uuid(form.get("id"));
      try { await createProject(db, owner, id, bundle, recipe, uploads, true); }
      catch (error) { if (error instanceof CreativeError) throw error; if ((error as Error).message.match(/image|pixel|PNG|input buffer/i)) throw new CreativeError("Use valid bounded PNG, JPEG or WebP images."); throw error; }
      return json({ id }, 202);
    }
    const body = await (await boundedBody(request, 16_000)).json() as Record<string, unknown>;
    const { db, actor, owner } = await creativeContext(uuid(body.branch));
    const id = uuid(body.project);
    const project = await projectFor(db, owner, id);
    await assertProductContext(actor, owner.branch, project.product, project.evidence.profile?.id);
    await changeProject(db, owner, id, body);
    return json(await projectDetails(db, owner, id));
  } catch (error) { return fail(error); }
}
