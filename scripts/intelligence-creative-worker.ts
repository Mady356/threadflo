import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { authorizeCreativeWorker, creativePool, currentCreativeActor, authorizePilotOperator } from "../lib/server/intelligence-creative";
import { workCreative } from "../lib/intelligence/creative/store";
import { workAutonomous } from "../lib/intelligence/creative/autonomous";
import { fixtureProviders } from "../lib/intelligence/creative/autonomous-providers";
import { bindPilotProvider, privatePilotCredentials } from "../lib/intelligence/creative/pilot-provider";
import { configuredPilotObjects } from "../lib/intelligence/creative/pilot-storage";
import { authorisedCommerceSignals } from "../lib/server/intelligence-ad-research";
import { calculateReport } from "../lib/server/intelligence-reports";
import { AuthError } from "../lib/server/auth";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";

async function main() {
  const pool = creativePool();
  if (process.argv.includes("--setup")) {
    for (const phase of [1,2,3,4]) await pool.query(await readFile(`intelligence/sql/creative-phase-${phase}.sql`, "utf8"));
    console.log("Creative schema is ready in the isolated Intelligence store.");
    return;
  }
  let stop = false;
  const credentials=process.env.THREADFLO_AD_CREDENTIAL_DIRECTORY;
  const journal=process.env.THREADFLO_AD_RECEIPT_DIRECTORY;
  const runtime=process.env.THREADFLO_AD_PROVIDER_TRANSPORT==="live" && credentials && journal
    ? {journal,secretFor:privatePilotCredentials(credentials),operator:authorizePilotOperator,transport:fetch,canDispatch:()=>!stop}
    : undefined;
  const fixture=fixtureProviders();
  process.once("SIGINT", () => { stop = true; });
  process.once("SIGTERM", () => { stop = true; });
  do {
    const task = await workAutonomous(pool,{
      authorize:authorizeCreativeWorker,
      providers:(project,run,authorize)=>project.fixture?fixture:runtime?bindPilotProvider(pool,project,run,runtime,authorize):fixture,
      objects:configuredPilotObjects,
      async signals(project) {
        const actor=await currentCreativeActor(project.actor,project.business);
        const sources=await authorisedCommerceSignals(actor,project.branch,project.product,project.id);
        try {
          const report=await calculateReport(actor,project.branch,{kind:"sales",period:"last30",group:"product"},new Date(),project.product);
          return [...sources,{id:"recorded-sales",summary:report.count?`${report.count} recorded product sales lines in the reporting window.`:"No matching lines in the scoped sales view.",
            limitation:"Settled original allocations in the canonical sales report. Returns, Shopify availability and operational stock are separate. No inference about demand.",
            observedAt:report.asOf}];
        } catch (error) {
          if (!(error instanceof AuthError) || ![403,404,422].includes(error.status)) throw error;
          return [...sources,{id:"recorded-sales",summary:"The exact-product sales view could not establish authorised line coverage.",
            limitation:"Coverage unknown. Do not infer sales, returns, inventory, Shopify availability or demand."}];
        }
      },
    }) ?? await workCreative(pool, authorizeCreativeWorker);
    if (!task && !stop && !process.argv.includes("--once")) await sleep(1000);
  } while (!stop && !process.argv.includes("--once"));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(closeIntelligenceDB);
