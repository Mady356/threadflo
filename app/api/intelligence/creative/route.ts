import { AuthError } from "@/lib/server/auth";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";
import { authorizeCreativeWorker, creativeContext } from "@/lib/server/intelligence-creative";
import { assertProductContext, readProductEvidence } from "@/lib/server/intelligence-product";
import { uuid } from "@/lib/server/intelligence-workspace";
import { advertisingDetails, brandLogo, enforceFinishedDownload, evidenceBinding, latestBrand, recordAdvertising, reviewFinished } from "@/lib/intelligence/creative/advertising";
import { assertAdSources, autonomousDetails, changeAutonomous } from "@/lib/intelligence/creative/autonomous";
import { AdvertisingInputError } from "@/lib/intelligence/creative/director";
import { mediaCostSummary } from "@/lib/intelligence/creative/media";
import { pilotAssetFor } from "@/lib/intelligence/creative/pilot-storage";
import { creativeRecipe } from "@/lib/intelligence/creative/recipe";
import { changeProject, createProject, CreativeError, projectDetails, projectFor } from "@/lib/intelligence/creative/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const pilotIntake=()=>process.env.THREADFLO_AD_PILOT_INTAKE==="1";
const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
function fail(error: unknown) {
  if (error instanceof AdvertisingInputError) return json({ error:error.message },400);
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
      return json({ evidence: bundle, fixture: true, pilotIntake:pilotIntake(), brand:await latestBrand(db,owner) });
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
      const artifact = await pilotAssetFor(db,project,uuid(q.get("artifact")),()=>authorizeCreativeWorker(project,true));
      if (artifact.lineage.planVersion===3 || (q.get("download")==="1" && artifact.lineage.planVersion===2)) {
        const current=await readProductEvidence(actor,owner.branch,project.product,project.evidence.profile?.id);
        if (evidenceBinding(current.bundle)!==evidenceBinding(project.evidence)) throw new CreativeError("Product evidence changed.",409);
        if (artifact.lineage.planVersion===3) await assertAdSources(db,project.id);
        if (q.get("download")==="1") await enforceFinishedDownload(db,project,artifact,current.bundle);
      }
      const extension = artifact.mime.split("/")[1];
      return new Response(new Uint8Array(artifact.bytes), { headers: { ...headers, "content-type": artifact.mime,
        "content-disposition": `${q.get("download") === "1" ? "attachment" : "inline"}; filename="threadflo-${artifact.kind}.${extension}"` } });
    }
    return json(await fullProject(db,owner,project));
  } catch (error) { return fail(error); }
}

async function fullProject(db: Parameters<typeof projectDetails>[0], owner:Parameters<typeof projectDetails>[1], project:Awaited<ReturnType<typeof projectFor>>) {
  const [details,advertising,charges,autonomous]=await Promise.all([projectDetails(db,owner,project.id),advertisingDetails(db,owner,project),mediaCostSummary(db,owner.businessId,project.id),autonomousDetails(db,project)]);
  return {...details,advertising,charges,autonomous};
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
      try { recipe = creativeRecipe(form.get("objective") ? {...Object.fromEntries(form),title:bundle.product.title.slice(0,48),use:"Advertising research"} : Object.fromEntries(form)); }
      catch (error) { throw new CreativeError((error as Error).message); }
      const photos = form.getAll("photos");
      const logo = form.get("logo");
      const uploads: Parameters<typeof createProject>[5] = [];
      for (const file of photos) {
        if (!(file instanceof File)) throw new CreativeError("Choose a product image.");
        uploads.push({ kind: "photo" as const, name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
      }
      if (logo instanceof File && logo.size) uploads.push({ kind: "logo" as const, name: logo.name, bytes: Buffer.from(await logo.arrayBuffer()) });
      if (!(logo instanceof File && logo.size) && form.get("reuseLogo")==="on") {
        const previous = await brandLogo(db,owner);
        if (previous) {
          const sourceProject = await projectFor(db,owner,previous.projectId);
          await assertProductContext(actor,owner.branch,sourceProject.product,sourceProject.evidence.profile?.id);
          uploads.push({kind:"logo",name:"Approved brand mark",bytes:previous.artifact.bytes});
        }
      }
      const audio=form.get("audio");
      if (audio instanceof File && audio.size) uploads.push({kind:"audio",name:audio.name,bytes:Buffer.from(await audio.arrayBuffer())});
      const clip=form.get("clip");
      if (clip instanceof File && clip.size) uploads.push({kind:"reference_clip",name:clip.name,bytes:Buffer.from(await clip.arrayBuffer())});
      const id = uuid(form.get("id"));
      const pilot=form.get("pilot")==="on";
      if (pilot && (!pilotIntake() || !form.get("objective"))) throw new CreativeError("Pilot intake requires a configured local workspace and objective.",403);
      try { await createProject(db, owner, id, bundle, recipe, uploads, !pilot, !pilot && !form.get("objective")); }
      catch (error) { if (error instanceof CreativeError) throw error; if ((error as Error).message.match(/approved MP4|second MP4/i)) throw new CreativeError((error as Error).message); if ((error as Error).message.match(/image|pixel|PNG|input buffer/i)) throw new CreativeError("Use valid bounded PNG, JPEG or WebP images."); throw error; }
      if (form.get("objective") && !pilot) await changeAutonomous(db,owner,await projectFor(db,owner,id),{
        action:"researchAd",objective:form.get("objective"),constraints:form.get("constraints")??"",unique:true,
      });
      return json({ id }, 202);
    }
    const body = await (await boundedBody(request, 16_000)).json() as Record<string, unknown>;
    const { db, actor, owner } = await creativeContext(uuid(body.branch));
    const id = uuid(body.project);
    const project = await projectFor(db, owner, id);
    await assertProductContext(actor, owner.branch, project.product, project.evidence.profile?.id);
    const autonomousAction=["researchAd","selectAdConcept","regenerateAdScene","cancelAdRun","shareAdBrand","expireAdPayloads","revokeAdAsset","confirmPilotEstimate"].includes(String(body.action));
    if (!autonomousAction && ["selectConcept","revise","export","approve","retry","cancel","reject","research"].includes(String(body.action)) &&
      (!project.fixture || (["selectConcept","revise","export"].includes(String(body.action)) && (await autonomousDetails(db,project)).runs.length)))
      throw new CreativeError("Use the advertising plan controls for this project.",409);
    if (body.action==="reviewFinished" || body.action==="selectConcept" || body.action==="research" || autonomousAction) {
      const live=await readProductEvidence(actor,owner.branch,project.product,project.evidence.profile?.id);
      if (evidenceBinding(live.bundle)!==evidenceBinding(project.evidence)) throw new CreativeError("Product evidence changed. Create a new project.",409);
      if (autonomousAction) await changeAutonomous(db,owner,project,body);
      else if (body.action==="reviewFinished") await reviewFinished(db,owner,project,body,live.bundle);
      else await recordAdvertising(db,owner,project,body);
    } else if (["brand","observation","feedback"].includes(String(body.action))) {
      await recordAdvertising(db,owner,project,body);
    } else {
      await changeProject(db,owner,id,body);
    }
    return json(await fullProject(db,owner,project));
  } catch (error) { return fail(error); }
}
