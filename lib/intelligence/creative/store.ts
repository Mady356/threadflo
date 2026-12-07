import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { evaluateFinish } from "./director";
import type { ProductEvidence } from "../product-evidence";
import { creativeRecipe, PRESETS, type Recipe } from "./recipe";
import { acceptedImage, acceptedSupportingVideo, fixtureSupportingClip, renderExports, RENDERER_VERSION, still } from "./render";

export type CreativeOwner = { userId: string; businessId: string; branch: string };
export type Project = { id: string; actor: string; business: string; branch: string; product: string; evidence: ProductEvidence; fixture: boolean };
type Task = { id: string; project: string; revision: number; kind: "candidate" | "export"; status: string; recipe: Recipe; lease: string; review: string | null; attempts: number };
const payload = "coalesce(payload.bytes,a.bytes) as bytes";
const withPayload = "left join intelligence_creative.artifact_payloads payload on payload.artifact=a.id";
type Asset = { id: string; kind: string; sha256: string; mime: string; bytes: Buffer; lineage: Record<string, unknown> };
export class CreativeError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
const tables = "intelligence_creative";
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export async function transaction<T>(pool: Pool, work: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const result = await work(db);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally { db.release(); }
}

export async function projectFor(db: Pool | PoolClient, owner: CreativeOwner, id: string, lock = false): Promise<Project> {
  const result = await db.query<Project>(`select * from ${tables}.projects
    where id=$1 and business=$2 and actor=$3 and branch=$4 ${lock ? "for update" : ""}`,
    [id, owner.businessId, owner.userId, owner.branch]);
  if (!result.rows[0]) throw new CreativeError("Creative project not found.", 404);
  return result.rows[0];
}

function acceptedWav(bytes:Buffer) {
  if (bytes.length < 44 || bytes.length > 3_000_000 || bytes.subarray(0,4).toString() !== "RIFF" || bytes.subarray(8,12).toString() !== "WAVE")
    throw new CreativeError("Use an approved WAV file under 3 MB.");
  return {mime:"audio/wav",width:undefined,height:undefined};
}

export async function retain(db: PoolClient, project: string, task: string | null, file: {
  kind: string; mime: string; bytes: Buffer; lineage: Record<string, unknown>;
}, id?:string) {
  const objects=(await db.query(`select to_regclass('${tables}.ad_pilot_objects') as present`)).rows[0].present;
  const usage = await db.query(`select coalesce(sum(coalesce(octet_length(coalesce(payload.bytes,a.bytes)),${objects?"object.size":"0"})),0) total
    from ${tables}.artifacts a ${withPayload} ${objects?`left join ${tables}.ad_pilot_objects object on object.artifact=a.id`:""} where a.project=$1`,[project]);
  if (Number(usage.rows[0].total)+file.bytes.length>96_000_000) throw new CreativeError("Local project storage allowance reached.",409);
  const {rows} = await db.query(`insert into ${tables}.artifacts(project,task,kind,lineage,sha256,mime,id)
    values($1,$2,$3,$4,$5,$6,coalesce($7::uuid,gen_random_uuid())) returning id`,[project,task,file.kind,file.lineage,digest(file.bytes),file.mime,id??null]);
  await db.query(`insert into ${tables}.artifact_payloads(artifact,bytes) values($1,$2)`,[rows[0].id,file.bytes]);
  return rows[0].id as string;
}

export async function createProject(pool: Pool, owner: CreativeOwner, id: string, evidence: ProductEvidence, recipe: Recipe,
  uploads: { kind: "photo" | "logo" | "audio" | "reference_clip"; name: string; bytes: Buffer }[], fixture: boolean, manualCandidate = true) {
  if (uploads.filter(f => f.kind === "photo").length < 1 || uploads.filter(f => f.kind === "photo").length > 3
     || uploads.filter(f => f.kind === "logo").length > 1 || uploads.filter(f => f.kind === "audio").length > 1 || uploads.filter(f => f.kind === "reference_clip").length > 1 || uploads.reduce((sum, f) => sum + f.bytes.length, 0) > 14_000_000)
    throw new CreativeError("Choose one to three product images and up to one logo, up to 14 MB total.");
  if (evidence.product.branch !== owner.branch) throw new CreativeError("Product belongs to another branch.", 403);
  const sources = await Promise.all(uploads.map(async (file, position) => {
    const image = file.kind === "audio" ? acceptedWav(file.bytes)
      : file.kind === "reference_clip" ? await acceptedSupportingVideo(file.bytes) : await acceptedImage(file.bytes);
    return { ...file, mime: image.mime, lineage: { origin: fixture ? "fixture" : "uploaded",
      name: file.name.slice(0, 120), position, width: image.width, height: image.height } };
  }));
  await transaction(pool, async db => {
    const inserted = await db.query(`insert into ${tables}.projects(id,actor,business,branch,product,evidence,fixture)
      values($1,$2,$3,$4,$5,$6,$7) on conflict(id) do nothing returning id`,
      [id,owner.userId,owner.businessId,owner.branch,evidence.product.id,evidence,fixture]);
    if (!inserted.rowCount) {
      const existing = await projectFor(db, owner, id);
      const first = (await db.query<Task>(`select * from ${tables}.tasks where project=$1 and revision=1 and kind='candidate'`, [id])).rows[0];
      const assets = (await db.query<Asset>(`select kind,sha256,lineage from ${tables}.artifacts where project=$1 and task is null order by (lineage->>'position')::int`, [id])).rows;
      if (existing.product !== evidence.product.id || existing.evidence.profile?.id !== evidence.profile?.id
        || existing.fixture !== fixture || JSON.stringify(creativeRecipe(first.recipe)) !== JSON.stringify(recipe)
        || JSON.stringify(assets.map(a => [a.kind, a.sha256])) !== JSON.stringify(sources.map(a => [a.kind, digest(a.bytes)])))
        throw new CreativeError("Project request changed. Start a new project.", 409);
      return;
    }
    for (const source of sources) await retain(db, id, null, source);
    await db.query(`insert into ${tables}.tasks(project,revision,kind,recipe,status) values($1,1,'candidate',$2,$3)`, [id,recipe,manualCandidate?"queued":"cancelled"]);
  });
  return id;
}

export async function projectDetails(pool: Pool, owner: CreativeOwner, id: string) {
  const project = await projectFor(pool, owner, id);
  const [tasks, artifacts, reviews, jobs, evaluations] = await Promise.all([
    pool.query(`select id,revision,kind,status,recipe,review,review_note,reviewed_at,reviewed_by,attempts,error,completed_at
      from ${tables}.tasks where project=$1 order by revision,kind`, [id]),
    pool.query(`select id,task,kind,mime,sha256,lineage from ${tables}.artifacts where project=$1 order by created_at,id`, [id]),
    pool.query(`select r.* from ${tables}.finished_reviews r join ${tables}.tasks t on t.id=r.task where t.project=$1`,[id]),
    pool.query(`select j.task,j.provider,j.external_id,j.status,j.polls from ${tables}.media_jobs j join ${tables}.tasks t on t.id=j.task where t.project=$1`,[id]),
    pool.query(`select e.* from ${tables}.finished_evaluations e join ${tables}.tasks t on t.id=e.task where t.project=$1`,[id]),
  ]);
  return { project, tasks: tasks.rows, artifacts: artifacts.rows, finishedReviews:reviews.rows, mediaJobs:jobs.rows, evaluations:evaluations.rows, cost: { kind: "keyless_local", paidProvider: "unavailable" } };
}

export async function changeProject(pool: Pool, owner: CreativeOwner, id: string, input: Record<string, unknown>) {
  await transaction(pool, async db => {
    await projectFor(db, owner, id, true);
    const candidate = (await db.query<Task>(`select * from ${tables}.tasks where project=$1 and kind='candidate' order by revision desc limit 1 for update`, [id])).rows[0];
    const revision = Number(input.revision);
    if (!candidate || candidate.revision !== revision) throw new CreativeError("This project revision changed.", 409);
    const action = input.action;
    if (action === "approve" || action === "reject") {
      const decision = action === "approve" ? "approved" : "rejected";
      const note = typeof input.note === "string" ? input.note.trim().slice(0, 600) : "";
      if (candidate.status !== "completed") throw new CreativeError("Wait for the candidate before reviewing.", 409);
      if (candidate.review === decision) return;
      if (candidate.review) throw new CreativeError("This review is recorded. Revise the plan to change it.", 409);
      await db.query(`update ${tables}.tasks set review=$2,review_note=$3,reviewed_at=now(),reviewed_by=$4 where id=$1`,
        [candidate.id,decision,note,owner.userId]);
      return;
    }
    if (action === "revise") {
      if (candidate.recipe.production) throw new CreativeError("Choose a new concept to revise an advertising plan.",409);
      if (!candidate.review && candidate.status !== "cancelled" && candidate.status !== "failed")
        throw new CreativeError("Review or cancel the current candidate before creating a revision.", 409);
      if (revision >= 20) throw new CreativeError("Start a new project after 20 revisions.", 409);
      const recipe = creativeRecipe({ ...candidate.recipe,
        ...Object.fromEntries(Object.keys(candidate.recipe).filter(key => Object.hasOwn(input,key)).map(key => [key,input[key]])) });
      await db.query(`insert into ${tables}.tasks(project,revision,kind,recipe) values($1,$2,'candidate',$3)`, [id,revision+1,recipe]);
      return;
    }
    if (action === "export") {
      if (candidate.review !== "approved") throw new CreativeError("Approve this candidate before exporting.", 409);
      await db.query(`insert into ${tables}.tasks(project,revision,kind,recipe) values($1,$2,'export',$3)
        on conflict(project,revision,kind) do nothing`, [id,revision,candidate.recipe]);
      return;
    }
    if (action === "cancel" || action === "retry") {
      if (input.kind !== "candidate" && input.kind !== "export") throw new CreativeError("Select a task.");
      const statuses = action === "cancel" ? ["queued","running"] : ["failed","cancelled"];
      await db.query(`update ${tables}.tasks set status=$4,lease=null,lease_until=null,error=null,
         attempts=case when $4='queued' then 0 else attempts end
         where project=$1 and revision=$2 and kind=$3 and status=any($5)`,
         [id,revision,input.kind,action === "cancel" ? "cancelled" : "queued",statuses]);
      if (input.kind==="candidate") await db.query(`update ${tables}.media_jobs set status=$2,updated_at=now()
        where task=$1 and status in ('waiting','cancelled')`,[candidate.id,action==="cancel"?"cancelled":"waiting"]);
      return;
    }
    throw new CreativeError("Unknown creative project action.");
  });
}

export async function artifactFor(pool: Pool | PoolClient, project: string, id: string) {
  const result = await pool.query<Asset>(`select a.*,${payload} from ${tables}.artifacts a ${withPayload}
    where a.project=$1 and a.id=$2`, [project,id]);
  const row = result.rows[0];
  if (!row?.bytes || digest(row.bytes) !== row.sha256) throw new CreativeError("Artifact unavailable.", 404);
  return row;
}

export async function workCreative(pool: Pool, authorize: (project: Project, verifyRevision?:boolean) => Promise<void>) {
  const lease = randomUUID();
  const task = await transaction(pool, async db => {
    await db.query(`update ${tables}.tasks set status='failed',lease=null,lease_until=null,error='Render attempts exhausted.'
      where status='running' and lease_until<=now() and attempts>=3`);
    return (await db.query<Task>(`with next as (
      select id from ${tables}.tasks where (status='queued' and runnable_at<=now()) or (status='running' and lease_until<=now())
      order by created_at,id for update skip locked limit 1)
      update ${tables}.tasks t set status='running',lease=$1,lease_until=now()+interval '8 minutes',attempts=attempts+1
      from next where t.id=next.id returning t.*`, [lease])).rows[0];
  });
  if (!task) return null;
  const renew = setInterval(() => { void pool.query(`update ${tables}.tasks set lease_until=now()+interval '8 minutes'
    where id=$1 and lease=$2 and status='running' and lease_until>now()`,[task.id,lease]).catch(()=>{}); },30_000);
  try {
    const project = (await pool.query<Project>(`select * from ${tables}.projects where id=$1`, [task.project])).rows[0];
    await authorize(project,Boolean(task.recipe.production));
    const sources = (await pool.query<Asset>(`select a.*,${payload} from ${tables}.artifacts a ${withPayload} where a.project=$1 and a.task is null order by (a.lineage->>'position')::int`, [task.project])).rows;
    const photos = sources.filter(a => a.kind === "photo").map(a => a.bytes);
    const logo = sources.find(a => a.kind === "logo")?.bytes;
    const audio = sources.find(a => a.kind === "audio")?.bytes;
    const referenceClip = sources.find(a => a.kind === "reference_clip")?.bytes;
    const plan = task.recipe.production;
    const method = plan?.method ?? "compose";
    let backdrop: Buffer|undefined;
    let supportClip: Buffer|undefined;
    let auxiliary: {kind:string;mime:string;bytes:Buffer;technical:object;provider:string;externalId:string|null}|undefined;
    if (method!=="compose" && !project.fixture) throw new CreativeError("Paid provider paths require separate approval.",409);
    if (!photos.length || sources.some(source => digest(source.bytes) !== source.sha256)) throw new CreativeError("Creative sources are unavailable or changed.");
    const lineage = { origin: "composed", fixture: project.fixture, recipeVersion: task.recipe.version,
      renderer: plan ? "threadflo-compose-v2" : RENDERER_VERSION, evidenceVersion: project.evidence.version, profile: project.evidence.profile,
      sources: sources.map(({id,sha256}) => ({id,sha256})), task: task.id, revision: task.revision,
      provider: "local-composition", estimatedMinor: 0, actualMinor: 0 };
    let files;
    const candidateTask = task.kind === "candidate" ? task.id : (await pool.query<{id:string}>(`select id from ${tables}.tasks
      where project=$1 and revision=$2 and kind='candidate'`,[task.project,task.revision])).rows[0]?.id;
    if (method!=="compose") {
      if (method==="clip" && referenceClip) {
        supportClip=referenceClip;
      } else if (task.kind==="export") {
        const media = (await pool.query<Asset>(`select a.*,${payload} from ${tables}.artifacts a ${withPayload}
          where a.task=$1 and a.kind=$2`,[candidateTask,method==="background"?"backdrop":"support_clip"])).rows[0];
        if (!media?.bytes || digest(media.bytes)!==media.sha256) throw new CreativeError("The reviewed supporting asset is unavailable.",409);
        lineage.sources.push({id:media.id,sha256:media.sha256});
        if (method==="background") backdrop=media.bytes; else supportClip=media.bytes;
      } else if (method==="background") {
        const {fixtureMediaProvider} = await import("./media");
        const result = await fixtureMediaProvider.generate({id:task.id,model:"fixture-background-v1",prompt:`Empty supporting scene for ${plan!.direction}. Keep all product imagery untouched.`});
        backdrop = result.bytes;
        auxiliary = {kind:"backdrop",mime:"image/png",bytes:backdrop,technical:{width:128,height:128},provider:fixtureMediaProvider.id,externalId:result.externalId};
      } else {
        const {fixtureClipProvider} = await import("./video-provider");
        const job = (await pool.query(`select external_id from ${tables}.media_jobs where task=$1`,[task.id])).rows[0];
        if (!job) {
          const externalId = await fixtureClipProvider.submit({id:task.id,image:photos[0],prompt:"Abstract supporting scene, without product imagery."});
          await transaction(pool,async db=>{
            const updated = await db.query(`update ${tables}.tasks set status='queued',lease=null,lease_until=null,runnable_at=now()+interval '1 second'
              where id=$1 and lease=$2 and status='running'`,[task.id,lease]);
            if (updated.rowCount) await db.query(`insert into ${tables}.media_jobs(task,provider,external_id,status) values($1,$2,$3,'waiting')
              on conflict(task) do nothing`,[task.id,fixtureClipProvider.id,externalId]);
          });
          return task.id;
        }
        const outcome = await fixtureClipProvider.poll(job.external_id);
        if (outcome.state!=="returned") throw new CreativeError("Fixture clip did not complete.");
        supportClip=await fixtureSupportingClip();
        auxiliary={kind:"support_clip",mime:"video/mp4",bytes:supportClip,technical:{duration:4},provider:fixtureClipProvider.id,externalId:job.external_id};
      }
    }
    if (task.kind === "candidate") {
      files = [{ kind: "candidate", mime: "image/png", bytes: await still(task.recipe, photos[0], logo, project.fixture, backdrop),
        technical: PRESETS[task.recipe.preset] }];
    } else {
      const candidate = (await pool.query<Asset>(`select a.*,${payload} from ${tables}.artifacts a join ${tables}.tasks t on t.id=a.task ${withPayload}
        where a.project=$1 and t.revision=$2 and t.kind='candidate' and t.review='approved' and a.kind='candidate'`,
        [task.project,task.revision])).rows[0];
      if (!candidate || digest(candidate.bytes) !== candidate.sha256) throw new CreativeError("Approved candidate unavailable.");
      files = (await renderExports(task.recipe, photos, logo, project.fixture, candidate.bytes,{backdrop,clip:supportClip,audio}))
        .map(file => ({...file, candidate: { id: candidate.id, sha256: candidate.sha256 }}));
    }
    await authorize(project,Boolean(task.recipe.production));
    await transaction(pool, async db => {
      await db.query(`select id from ${tables}.projects where id=$1 for update`,[task.project]);
      const owned = await db.query(`update ${tables}.tasks set status='completed',completed_at=now(),lease=null,lease_until=null
        where id=$1 and lease=$2 and status='running' and lease_until>now() returning id`, [task.id,lease]);
      if (!owned.rowCount) return;
      if (plan && task.kind==="export") await db.query(`insert into ${tables}.finished_evaluations(task,results) values($1,$2)`,
        [task.id,evaluateFinish(plan.brand,task.recipe.approvedClaims,photos.length)]);
      if (auxiliary) {
        const {provider,externalId,technical,...file}=auxiliary;
        await retain(db,task.project,task.id,{...file,lineage:{...lineage,origin:"synthetic_fixture",provider,externalId,technical}});
      }
      if (auxiliary?.kind==="support_clip") await db.query(`update ${tables}.media_jobs set status='completed',polls=polls+1,updated_at=now() where task=$1`,[task.id]);
      for (const {technical,...file} of files) await retain(db, task.project, task.id, { ...file, lineage: { ...lineage, technical, ...(plan?{planVersion:2,method,videoSources:method==="clip"?["animated_photographs",referenceClip?"approved_original_footage":"synthetic_supporting_clip"]:["animated_photographs"]}:{}),
        ...("candidate" in file ? { approvedCandidate: file.candidate } : {}) } });
    });
  } catch (error) {
    await pool.query(`update ${tables}.tasks set status='failed',error=$3,lease=null,lease_until=null
      where id=$1 and lease=$2 and status='running'`, [task.id,lease, error instanceof CreativeError ? error.message : "Rendering or source verification failed. Check worker configuration and retry."]);
  } finally { clearInterval(renew); }
  return task.id;
}
