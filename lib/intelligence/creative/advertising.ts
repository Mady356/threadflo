import { payloadHash } from "@/lib/research/json";
import type { Pool } from "pg";
import type { ProductEvidence } from "../product-evidence";
import { CHECKS, brandSpec, feedbackTypes, performanceReferenceFields, plain, researchStrategy, reviewedObservation, type Brand, type Concept, type ResearchRow } from "./director";
import { CreativeError, artifactFor, projectFor, transaction, type CreativeOwner, type Project } from "./store";
import type { Recipe } from "./recipe";

const schema = "intelligence_creative";
const hash = payloadHash;
export type Production = { version:2|3; strategy:string; direction:Concept["id"]; layout:Concept["layout"]; method:Concept["method"];
  brand:Brand; brandVersion:string|null; evidence:string; outline:Concept["scenes"]; requiredChecks:typeof CHECKS };

export function evidenceBinding(evidence: ProductEvidence) {
  return hash([evidence.product,evidence.profile,evidence.fields,evidence.coverage]);
}

function keys(owner: CreativeOwner) { return [owner.businessId,owner.userId,owner.branch]; }
export async function latestBrand(db: Pool, owner: CreativeOwner) {
  return (await db.query<ResearchRow>(`select id,kind,payload,created_at from ${schema}.ad_memory
    where business=$1 and actor=$2 and branch=$3 and kind='brand' order by created_at desc,id desc limit 1`,keys(owner))).rows[0] ?? null;
}
async function memoryFor(db: Pool, owner: CreativeOwner, product: string) {
  return (await db.query<ResearchRow>(`select id,kind,payload,created_at from ${schema}.ad_memory
    where business=$1 and actor=$2 and branch=$3 and product=$4 order by created_at desc,id desc limit 48`,[...keys(owner),product])).rows;
}
export async function brandLogo(db: Pool, owner: CreativeOwner) {
  const brand = await latestBrand(db,owner);
  if (typeof brand?.payload.project !== "string" || typeof brand.payload.logo !== "string") return;
  await projectFor(db,owner,brand.payload.project);
  return {projectId:brand.payload.project, artifact:await artifactFor(db,brand.payload.project,brand.payload.logo)};
}

export async function advertisingDetails(db: Pool, owner: CreativeOwner, project: Project) {
  const [brand,memory,strategies] = await Promise.all([
    latestBrand(db,owner), memoryFor(db,owner,project.product),
    db.query(`select id,snapshot,created_at from ${schema}.ad_strategies where project=$1 order by created_at desc,id desc limit 12`,[project.id]),
  ]);
  return {brand,memory,strategies:strategies.rows,performanceReferenceFields};
}

export async function recordAdvertising(db: Pool, owner: CreativeOwner, project: Project, input: Record<string,unknown>,
  model?: (context:unknown)=>Promise<unknown>) {
  const writeMemory = (kind: string, payload: object, product: string|null = project.product) =>
    db.query(`insert into ${schema}.ad_memory(business,actor,branch,product,project,kind,payload) values($1,$2,$3,$4,$5,$6,$7)`,
      [...keys(owner),product,project.id,kind,payload]);
  if (input.action === "brand") {
    if (input.reviewed!==true) throw new CreativeError("Confirm the brand settings.");
    const logo = (await db.query<{id:string;sha256:string}>(`select id,sha256 from ${schema}.artifacts
      where project=$1 and task is null and kind='logo' limit 1`,[project.id])).rows[0];
    const prior = logo ? null : await latestBrand(db,owner);
    const mark = logo ? {logo:logo.id,logoHash:logo.sha256,project:project.id}
      : prior ? {logo:prior.payload.logo,logoHash:prior.payload.logoHash,project:prior.payload.project} : {};
    await writeMemory("brand",{...brandSpec(input),...mark},null);
    return;
  }
  if (input.action === "observation") {
    await writeMemory("observation",reviewedObservation(input));
    return;
  }
  if (input.action === "feedback") {
    if (input.reviewed!==true || !feedbackTypes.some(type=>type===input.type)) throw new CreativeError("Confirm reviewed feedback.");
    await writeMemory("feedback",{type:input.type,concept:plain(input.concept,32),note:plain(input.note,500,true)});
    return;
  }
  if (input.action === "research") {
    const [brand,memory] = await Promise.all([latestBrand(db,owner),memoryFor(db,owner,project.product)]);
    const result = await researchStrategy(project.evidence,plain(input.objective,300,true),memory,model,brand?.payload);
    const snapshot = {...result,brand: brand?.payload ?? brandSpec({}),brandVersion:brand?.id??null,
      evidence:evidenceBinding(project.evidence), price:{currency:null, estimatedMinor:0, reservedMinor:0, reportedMinor:0, unresolved:0, mode:"keyless_fixture"}};
    await db.query(`insert into ${schema}.ad_strategies(project,snapshot) values($1,$2)`,[project.id,snapshot]);
    return;
  }
  if (input.action !== "selectConcept") throw new CreativeError("Unknown advertising action.");
  await transaction(db,async client=>{
    await projectFor(client,owner,project.id,true);
    const strategy = (await client.query(`select id,snapshot from ${schema}.ad_strategies where project=$1 and id::text=$2`,
      [project.id,input.strategy])).rows[0];
    const concept = strategy?.snapshot.concepts.find((item:Concept)=>item.id===input.concept) as Concept|undefined;
    if (!concept || strategy.snapshot.evidence!==evidenceBinding(project.evidence)) throw new CreativeError("Research this product scope again.",409);
    const latest = (await client.query<{revision:number;status:string;recipe:Recipe}>(`select revision,status,recipe from ${schema}.tasks
      where project=$1 and kind='candidate' order by revision desc limit 1 for update`,[project.id])).rows[0];
    if (!latest || latest.revision!==input.revision || ["running","queued"].includes(latest.status) || latest.revision>=20)
      throw new CreativeError("Wait for or cancel the current candidate and reload.",409);
    const production: Production = {version:2,strategy:strategy.id,direction:concept.id,layout:concept.layout,method:concept.method,
      brand:strategy.snapshot.brand,brandVersion:strategy.snapshot.brandVersion,evidence:strategy.snapshot.evidence,outline:concept.scenes,requiredChecks:CHECKS};
    const caption = input.caption===undefined ? concept.caption : plain(input.caption,72,true);
    if (!concept.copyChoices.includes(caption)) throw new CreativeError("Use an approved copy option for this concept.");
    const recipe: Recipe = {...latest.recipe,title:concept.headline,caption,approvedClaims:"",production};
    await client.query(`insert into ${schema}.tasks(project,revision,kind,recipe) values($1,$2,'candidate',$3)`,[project.id,latest.revision+1,recipe]);
    await client.query(`insert into ${schema}.ad_memory(business,actor,branch,product,project,kind,payload) values($1,$2,$3,$4,$5,'feedback',$6)`,
      [...keys(owner),project.product,project.id,{type:caption===concept.caption?"accept_concept":"revise_copy",concept:concept.id,strategy:strategy.id,caption}]);
  });
}

type FinishedArtifact = {id:string;kind:string;sha256:string;lineage:{technical?:object;sources?:object}};
export async function reviewFinished(db:Pool, owner:CreativeOwner, project:Project, input:Record<string,unknown>, liveEvidence:ProductEvidence) {
  const decision = input.decision;
  if (decision!=="approved" && decision!=="rejected") throw new CreativeError("Choose a finished-output review decision.");
  if (evidenceBinding(liveEvidence)!==evidenceBinding(project.evidence)) throw new CreativeError("Product evidence changed. Start a project with current evidence.",409);
  const note = plain(input.note,500,decision==="rejected");
  return transaction(db,async client=>{
    await projectFor(client,owner,project.id,true);
    const task = (await client.query<{id:string;recipe:Recipe}>(`select id,recipe from ${schema}.tasks
      where id::text=$1 and project=$2 and kind='export' and status='completed' for update`,[input.task,project.id])).rows[0];
    if (!task?.recipe.production) throw new CreativeError("Finished export unavailable.",404);
    if (task.recipe.production.version===3 && decision==="approved" && (await client.query(`select 1 from ${schema}.artifacts
      where project=$1 and task is null and (lineage ? 'revokedAt') limit 1`,[project.id])).rowCount)
      throw new CreativeError("An approved source has been revoked.",409);
    const artifacts = (await client.query<FinishedArtifact>(`select id,kind,sha256,lineage from ${schema}.artifacts
      where task=$1 and kind in ('image','video') order by kind`,[task.id])).rows;
    const expected = artifacts.map(({id,sha256})=>({id,sha256}));
    if (expected.length!==2 || !Array.isArray(input.artifacts) || input.artifacts.length!==2 ||
      expected.some(artifact=>!(input.artifacts as typeof expected).some(item=>item?.id===artifact.id && item?.sha256===artifact.sha256)))
      throw new CreativeError("Review the exact finished image and video.",409);
    const evaluation=(await client.query(`select results from ${schema}.finished_evaluations where task=$1`,[task.id])).rows[0];
    if (!evaluation || (decision==="approved" && evaluation.results.hardFailures.length))
      throw new CreativeError("Resolve deterministic evaluation failures before approval.",409);
    const provided = input.checks as Partial<Record<typeof CHECKS[number],boolean>>|undefined;
    const checks = Object.fromEntries(CHECKS.map(key=>[key,key==="technical"?artifacts.every(row=>Boolean(row.lineage.technical)):provided?.[key]===true]));
    if (decision==="approved" && CHECKS.some(key=>!checks[key])) throw new CreativeError("Resolve failed review checks before approval.",409);
    const binding = {artifacts:expected,sources:artifacts[0].lineage.sources,format:task.recipe.preset,
      evidence:evidenceBinding(liveEvidence),profile:liveEvidence.profile,plan:hash(task.recipe)};
    const saved = await client.query(`insert into ${schema}.finished_reviews(task,actor,binding,checks,decision,note)
      values($1,$2,$3,$4,$5,$6) on conflict(task) do nothing returning task`,[task.id,owner.userId,binding,checks,decision,note]);
    if (!saved.rowCount) throw new CreativeError("This finished version is already reviewed. Revise the plan for a new review.",409);
    await client.query(`insert into ${schema}.ad_memory(business,actor,branch,product,project,kind,payload) values($1,$2,$3,$4,$5,'feedback',$6)`,
      [...keys(owner),project.product,project.id,{type:decision==="approved"?"approve_output":"reject_media",task:task.id,note}]);
  });
}

export async function enforceFinishedDownload(db:Pool, project:Project, artifact:{id:string;kind:string;sha256:string;lineage:Record<string,unknown>}, evidence:ProductEvidence) {
  if (artifact.lineage.planVersion!==2 && artifact.lineage.planVersion!==3) return;
  if (artifact.kind!=="image" && artifact.kind!=="video") throw new CreativeError("This artifact is a review reference.",409);
  const {rows} = await db.query(`select binding from ${schema}.finished_reviews where task::text=$1 and decision='approved'`,[artifact.lineage.task]);
  if (artifact.lineage.planVersion===3) {
    const revoked=await db.query(`select 1 from ${schema}.artifacts
      where project=$1 and task is null and (lineage ? 'revokedAt') limit 1`,[project.id]);
    if (revoked.rowCount) throw new CreativeError("An approved source has been revoked.",409);
  }
  if (!rows[0] || rows[0].binding.evidence!==evidenceBinding(evidence) ||
      !rows[0].binding.artifacts.some((asset:{id:string;sha256:string})=>asset.id===artifact.id && asset.sha256===artifact.sha256))
    throw new CreativeError("Approve this exact finished output before download.",409);
}
