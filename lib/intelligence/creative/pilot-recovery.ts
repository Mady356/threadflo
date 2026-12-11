import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Pool } from "pg";
import { recoverMediaReceipt } from "./media";
import { CreativeError, transaction, type Project } from "./store";

const schema="intelligence_creative";

export async function pilotRecoveryDetails(db:Pool,project:Project,estimate:string) {
  const {rows}=await db.query<{
    request:string;provider:string;model:string;external_id:string|null;charge_status:string|null;reserved_minor:number|null;
    actual_minor:number|null;currency:string|null;overrun:boolean|null;receipts:unknown;
  }>(`select o.id request,o.name,o.model,o.provider,o.status operation_status,
    coalesce(o.external_id,c.external_id) external_id,c.status charge_status,c.reserved_minor,c.actual_minor,c.currency,c.overrun,c.reconciliation,
    coalesce((select jsonb_agg(r.receipt order by r.recorded_at,r.digest) from ${schema}.media_receipts r where r.business=c.business and r.request=c.request),'[]') receipts,
    case when c.overrun then 'Compare original witnesses with the provider statement and verify the applicable tariff.'
      when c.actual_minor is null and c.request is not null then 'Provide provider billing evidence or definitive proof of non-submission.'
      else null end operator_action
    from ${schema}.ad_pilot_estimates e join ${schema}.ad_operations o on o.run=e.run
    left join ${schema}.charges c on c.business=$2 and c.request=o.id
    where e.project=$1 and e.id::text=$3 order by o.updated_at,o.id`,[project.id,project.business,estimate]);
  return rows;
}

export async function readAcceptedJob(root:string,operation:string) {
  if (!isAbsolute(root) || !/^[a-f0-9-]{36}$/i.test(operation)) throw new CreativeError("Invalid private job journal.");
  const id=(await readFile(join(root,operation+".job"),"utf8")).trim();
  if (!/^[\w-]{1,100}$/.test(id)) throw new CreativeError("The journal contains an invalid provider job identity.");
  return id;
}

export async function recoverPilotOperation(db:Pool,project:Project,estimate:string,operation:string,journal:string) {
  const evidence=(await pilotRecoveryDetails(db,project,estimate)).find(row=>row.request===operation&&row.charge_status);
  if (!evidence) throw new CreativeError("The operation is outside this project or has no charge.",404);
  const job=await readAcceptedJob(journal,operation).catch(error=>{
    if ((error as NodeJS.ErrnoException).code==="ENOENT") return null;
    throw error;
  });
  if (job && evidence.provider!=="runway-gen4.5") throw new CreativeError("Unexpected journal job for this provider.",409);
  if (job) await transaction(db,async client=>{
    const {rows:[current]}=await client.query(`select external_id from ${schema}.ad_operations where id=$1 for update`,[operation]);
    if ((current.external_id && current.external_id!==job) || (evidence.external_id && evidence.external_id!==job))
      throw new CreativeError("Journal and database job identities differ. Keep both records for reconciliation.",409);
    await client.query(`update ${schema}.ad_operations set external_id=$2 where id=$1`,[operation,job]);
    await client.query(`update ${schema}.charges set external_id=coalesce(external_id,$3)
      where business=$1 and request=$2`,[project.business,operation,job]);
  });
  let receipt=false;
  try { await recoverMediaReceipt(db,journal,project.business,operation); receipt=true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code!=="ENOENT") throw error; }
  return {job:job??evidence.external_id,receipt,action:"Reconcile against the provider statement. This command never submits or polls a job."};
}
