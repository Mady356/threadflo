import { intelligenceLocalDB } from "./intelligence-database";
import { intelligenceActor, scope } from "./intelligence-workspace";
import { evidenceBinding } from "@/lib/intelligence/creative/advertising";
import { assertProductContext, readProductEvidence } from "./intelligence-product";
import { CreativeError, type Project } from "@/lib/intelligence/creative/store";
import type { OperationalActor } from "./operational/authz";

export function creativeLocalEnabled() {
  return process.env.THREADFLO_CREATIVE_LOCAL === "1" && process.env.NODE_ENV !== "production" &&
    !process.env.VERCEL_ENV && !process.env.VERCEL_GIT_PULL_REQUEST_ID &&
    Boolean(process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL);
}

export function creativePool() {
  const db = creativeLocalEnabled() && intelligenceLocalDB();
  if (!db) throw new CreativeError("Creative projects require the isolated local workspace.", 404);
  return db;
}

export async function currentCreativeActor(userId: string, businessId: string): Promise<OperationalActor> {
  const { rows } = await creativePool().query(`select p.role, g.id from user_profiles p join business_groups g
    on g.auth_business_id=p.business_id where p.user_id=$1 and p.business_id=$2`, [userId,businessId]);
  if (rows.length !== 1 || !["owner","admin","manager"].includes(rows[0].role))
    throw new CreativeError("Creative projects require current manager access.", 403);
  return { userId, businessId, businessGroupId: rows[0].id, role: rows[0].role, isDemo: true };
}

export async function creativeContext(branch: string) {
  const db = creativePool();
  const signedIn = await intelligenceActor();
  const actor = await currentCreativeActor(signedIn.userId, signedIn.businessId);
  await scope(actor, branch, "business");
  return { db, actor, owner: { userId: actor.userId, businessId: actor.businessId, branch } };
}

export async function authorizeCreativeWorker(project: Project, verifyRevision = false) {
  const actor = await currentCreativeActor(project.actor, project.business);
  await scope(actor, project.branch, "business");
  if (verifyRevision) {
    const {bundle} = await readProductEvidence(actor,project.branch,project.product,project.evidence.profile?.id);
    if (evidenceBinding(bundle)!==evidenceBinding(project.evidence)) throw new CreativeError("Product evidence changed.",409);
  } else {
    await assertProductContext(actor,project.branch,project.product,project.evidence.profile?.id);
  }
}

export async function authorizePilotOperator(id:string,business:string,branch:string) {
  const actor=await currentCreativeActor(id,business);
  if (!["owner","admin"].includes(actor.role)) throw new CreativeError("Advertising activation requires an owner or administrator.",403);
  await scope(actor,branch,"business");
}
