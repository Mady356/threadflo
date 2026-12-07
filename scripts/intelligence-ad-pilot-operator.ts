import { lstat, readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { activatePilot, configurePilot, configurePilotAllowance, revokePilot, type PilotSettings } from "../lib/intelligence/creative/pilot-authority";
import { recoverPilotOperation, pilotRecoveryDetails } from "../lib/intelligence/creative/pilot-recovery";
import { privatePilotCredentials } from "../lib/intelligence/creative/pilot-provider";
import { configuredPilotObjects, pilotAssets } from "../lib/intelligence/creative/pilot-storage";
import { expireUnfinishedCreativePayloads } from "../lib/intelligence/creative/autonomous-storage";
import { reconcileMedia } from "../lib/intelligence/creative/media";
import { authorizeCreativeWorker, authorizePilotOperator, creativePool } from "../lib/server/intelligence-creative";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import type { Project } from "../lib/intelligence/creative/store";

async function privateJson<T>(path:string) {
  const stat=isAbsolute(path)?await lstat(path):null;
  if (!stat?.isFile() || stat.mode&0o077 || stat.size>16_000) throw Error("Use a private JSON configuration or billing evidence file.");
  return JSON.parse(await readFile(path,"utf8")) as T;
}

async function main() {
  const [action,id,operator,arg,proofFile]=process.argv.slice(2);
  if (!action || !id || !operator) throw Error("Usage: intelligence-ad-pilot-operator <command> <project or estimate> <operator id> [argument]");
  const db=creativePool();
  const projectAction=["configure","allowance","purge"].includes(action);
  const {rows:[project]}=await db.query<Project>(projectAction
    ?"select p.* from intelligence_creative.projects p where p.id::text=$1"
    :"select p.* from intelligence_creative.projects p join intelligence_creative.ad_pilot_estimates e on e.project=p.id where e.id::text=$1",[id]);
  if (!project || project.fixture) throw Error("An isolated registered pilot draft is required.");
  const owner={userId:project.actor,businessId:project.business,branch:project.branch};
  const verify=()=>authorizePilotOperator(operator,project.business,project.branch);
  await verify();
  if (action==="configure") {
    await authorizeCreativeWorker(project,true);
    await configurePilot(db,project,operator,await privateJson<PilotSettings>(arg),authorizePilotOperator);
    console.log("Pilot account, rights and storage configuration saved.");
  } else if (action==="allowance") {
    await configurePilotAllowance(db,project,operator,await privateJson<Parameters<typeof configurePilotAllowance>[3]>(arg),authorizePilotOperator);
    console.log("Versioned business allowance saved. Merchant approval is required per estimate.");
  } else if (action==="activate") {
    await authorizeCreativeWorker(project,true);
    const credentials=process.env.THREADFLO_AD_CREDENTIAL_DIRECTORY, journal=process.env.THREADFLO_AD_RECEIPT_DIRECTORY;
    if (process.env.THREADFLO_AD_PROVIDER_TRANSPORT!=="live" || !credentials || !journal || !isAbsolute(journal))
      throw Error("Pilot activation requires the operator-enabled runner and private credential and receipt directories.");
    const {rows:[row]}=await db.query<{settings:PilotSettings}>("select settings from intelligence_creative.ad_pilot_profiles where project=$1",[project.id]);
    if (!row) throw Error("Configure the approved provider accounts and storage.");
    const secretFor=privatePilotCredentials(credentials);
    await Promise.all([secretFor("openai",row.settings.accounts.openai),secretFor("runway",row.settings.accounts.runway),
      ...(row.settings.accounts.youtube?[secretFor("youtube",row.settings.accounts.youtube)]:[])]);
    configuredPilotObjects(row.settings.objectBackend,verify);
    console.log(await activatePilot(db,owner,id,operator,arg,authorizePilotOperator));
  } else if (action==="revoke") {
    await revokePilot(db,id,operator,authorizePilotOperator);
    console.log("Pilot grant revoked. Existing job and charge evidence retained.");
  } else if (action==="status") {
    console.log(JSON.stringify(await pilotRecoveryDetails(db,project,id),null,2));
  } else if (action==="recover") {
    const journal=process.env.THREADFLO_AD_RECEIPT_DIRECTORY;
    if (!journal || !isAbsolute(journal)) throw Error("Configure the private provider journal.");
    console.log(await recoverPilotOperation(db,project,id,arg,journal));
  } else if (action==="reconcile") {
    const evidence=await pilotRecoveryDetails(db,project,id);
    if (!evidence.some(row=>row.request===arg && row.charge_status)) throw Error("Select an unresolved charge from the scoped estimate.");
    const proof=await privateJson<Omit<Parameters<typeof reconcileMedia>[3],"operator">>(proofFile);
    if (!["billed","confirmed_not_submitted"].includes(proof.disposition)) throw Error("Select a supported provider billing disposition.");
    await reconcileMedia(db,project.business,arg,{operator,providerReference:proof.providerReference,billedMinor:proof.billedMinor,
      disposition:proof.disposition,revisedPriceVersion:proof.revisedPriceVersion});
    console.log("Original billing evidence and the operator reconciliation are retained.");
  } else if (action==="purge") {
    const {rows:[row]}=await db.query<{settings:PilotSettings}>("select settings from intelligence_creative.ad_pilot_profiles where project=$1",[project.id]);
    if (!row) throw Error("Set the pilot retention policy.");
    const removed=await pilotAssets(db,project,row.settings.objectBackend,configuredPilotObjects,verify).purgeAbandoned(row.settings.abandonedDays);
    const staging=await expireUnfinishedCreativePayloads(db,owner,project.id,row.settings.abandonedDays);
    console.log({objects:removed,staging});
  } else throw Error("Unsupported pilot command.");
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Pilot operator action failed.");process.exitCode=1;}).finally(closeIntelligenceDB);
