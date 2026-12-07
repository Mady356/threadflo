import { readFile, stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { authorizeCreativeWorker, creativePool, currentCreativeActor } from "../lib/server/intelligence-creative";
import { workCreative } from "../lib/intelligence/creative/store";
import { workAutonomous } from "../lib/intelligence/creative/autonomous";
import { authorisedProviders, fixtureProviders, type ProviderGrant } from "../lib/intelligence/creative/autonomous-providers";
import { calculateReport } from "../lib/server/intelligence-reports";
import { AuthError } from "../lib/server/auth";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";

async function main() {
  const pool = creativePool();
  if (process.argv.includes("--setup")) {
    for (const phase of [1,2,3]) await pool.query(await readFile(`intelligence/sql/creative-phase-${phase}.sql`, "utf8"));
    console.log("Creative schema is ready in the isolated Intelligence store.");
    return;
  }
  const grantFile=process.env.THREADFLO_ADVERTISING_OPERATOR_GRANT;
  let grant:ProviderGrant|undefined;
  if (grantFile) {
    if (!grantFile.startsWith("/") || ((await stat(grantFile)).mode & 0o077)!==0)
      throw Error("The local provider grant must be a private file.");
    grant={...JSON.parse(await readFile(grantFile,"utf8")),
      openAIKey:process.env.THREADFLO_AD_OPENAI_KEY??"",runwayKey:process.env.THREADFLO_AD_RUNWAY_KEY??""} as ProviderGrant;
  }
  const fixture=fixtureProviders();
  let stop = false;
  process.once("SIGINT", () => { stop = true; });
  process.once("SIGTERM", () => { stop = true; });
  do {
    const task = await workAutonomous(pool,{
      authorize:authorizeCreativeWorker,
      providers:(project,evidence)=>project.fixture?fixture:grant?authorisedProviders(project,evidence,grant):fixture,
      async signals(project) {
        const actor=await currentCreativeActor(project.actor,project.business);
        try {
          const report=await calculateReport(actor,project.branch,{kind:"sales",period:"last30",group:"product"},new Date(),project.product);
          return [{id:"recorded-sales",summary:report.count?`${report.count} recorded product sales lines in the reporting window.`:"No matching lines in the scoped sales view.",
            limitation:"Settled original allocations in the canonical sales report. Returns, Shopify availability and operational stock are separate. No inference about demand.",
            observedAt:report.asOf}];
        } catch (error) {
          if (!(error instanceof AuthError) || ![403,404,422].includes(error.status)) throw error;
          return [{id:"recorded-sales",summary:"The exact-product sales view could not establish authorised line coverage.",
            limitation:"Coverage unknown. Do not infer sales, returns, inventory, Shopify availability or demand."}];
        }
      },
    }) ?? await workCreative(pool, authorizeCreativeWorker);
    if (!task && !stop && !process.argv.includes("--once")) await sleep(1000);
  } while (!stop && !process.argv.includes("--once"));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(closeIntelligenceDB);
