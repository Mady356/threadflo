import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { activatePilot, configurePilot, configurePilotAllowance, type PilotSettings } from "../lib/intelligence/creative/pilot-authority";
import { authorizePilotOperator, creativePool } from "../lib/server/intelligence-creative";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import { projectFor } from "../lib/intelligence/creative/store";
import { branch, owner, product, profileId } from "./intelligence-phase1-fixture";

const expect=playwrightExpect.configure({timeout:45_000});

async function main() {
  const output = process.env.THREADFLO_CREATIVE_OUTPUT;
  const origin = new URL(process.env.THREADFLO_CREATIVE_BROWSER_URL ?? "http://localhost:3202");
  assert.ok(output);
  assert.equal(origin.protocol,"http:");
  assert.equal(origin.hostname,"localhost");
  assert.ok(origin.port);
  await mkdir(output,{recursive:true});
  const browser = await chromium.launch({channel:"chrome",headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true,
      extraHTTPHeaders:{"x-intelligence-test-token":process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only"}});
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {origin:origin.origin});
    page.setDefaultTimeout(50_000);
    const errors: string[] = [];
    const external: string[] = [];
    page.on("pageerror",error=>errors.push(error.message));
    await page.route("**/*",route=>{
      if (new URL(route.request().url()).origin === origin.origin) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    await page.goto(new URL("/login?next=%2Fintelligence",origin).href);
    await page.getByLabel("Email",{exact:true}).waitFor();
    for (let i=0; i<12 && !(await page.getByRole("button",{name:"Hide password",exact:true}).count());i++) {
      await page.getByRole("button",{name:"Show password",exact:true}).click();
      await page.waitForTimeout(250);
    }
    await page.getByRole("button",{name:"Hide password",exact:true}).waitFor();
    await page.getByLabel("Email",{exact:true}).fill("phase1-fixture@example.invalid");
    await page.getByLabel("Password",{exact:true}).fill("synthetic-local-password");
    await page.getByRole("button",{name:"Log in",exact:true}).click();
    await page.waitForFunction(()=>Boolean(localStorage.getItem("satvaseekr-dev-auth-user")));
    await page.evaluate(entity=>{
      const user = JSON.parse(localStorage.getItem("satvaseekr-dev-auth-user")!);
      sessionStorage.setItem(`threadflo:active-entity:${user.id}:${user.businessId}`,entity);
    },branch);
    await page.goto(new URL(`/intelligence?product=${product}&profile=${profileId}`,origin).href);
    await page.getByRole("link",{name:"Create creative project"}).click();
    await expect(page.getByRole("heading",{name:"Creative project",exact:true})).toBeVisible();
    await page.getByLabel("Advertising objective",{exact:true}).fill("Show brim, seams and construction details");
    await page.getByLabel("Product images",{exact:true}).setInputFiles([join(output,"inputs/cap-front.png"),join(output,"inputs/cap-side.png")]);
    await page.getByLabel("Logo",{exact:true}).setInputFiles(join(output,"inputs/fixture-logo.png"));
    await page.getByRole("checkbox",{name:/I have approval to use these images/}).check();
    await page.getByText("Register an operator-controlled pilot draft").click();
    await page.getByRole("button",{name:"Register pilot draft",exact:true}).click();
    await expect(page.getByText(/Isolated pilot workspace/)).toBeVisible();
    const id=new URL(page.url()).searchParams.get("project");
    assert.ok(id);
    const db=creativePool(), scope={userId:owner.userId,businessId:owner.businessId,branch};
    const stored=await projectFor(db,scope,id);
    const settings:PilotSettings={textModel:"gpt-5.4-mini-2026-03-17",imageModel:"gpt-image-2.6-flare",
      accounts:{openai:"synthetic-browser-openai",runway:"synthetic-browser-runway"},
      outputHosts:["video-fixtures.threadflo.invalid"],researchSources:[],allowanceVersion:"browser-synthetic-"+id,
      processing:{productImages:true,providerOutputs:true,reviewedEvidence:true,rightsRecord:"synthetic-browser-approval"},
      objectBackend:"test-private-files",abandonedDays:7};
    const rate={provider:"openai-responses",model:settings.textModel,version:"browser-fixture",source:"Synthetic tariff",
      date:new Date().toISOString().slice(0,10),maxMinor:6,expectedMinor:3};
    await configurePilotAllowance(db,stored,owner.userId,{currency:"USD",limitMinor:80,
      allowanceVersion:settings.allowanceVersion,prices:[rate]},authorizePilotOperator);
    await configurePilot(db,stored,owner.userId,settings,authorizePilotOperator);
    await page.getByRole("button",{name:"Estimate research costs"}).click();
    await expect(page.getByRole("heading",{name:"Research estimate"})).toBeVisible();
    await expect(page.getByText(/Estimated provider cost (?:US)?\$0\.06 to (?:US)?\$0\.12/)).toBeVisible();
    await expect(page.getByText(/Reserved (?:US)?\$0\.00 · Reported expenditure (?:US)?\$0\.00 · 0 unresolved/)).toBeVisible();
    await page.getByText("I approve this exact plan and maximum charge.").click();
    await page.getByRole("button",{name:/Approve maximum (?:US)?\$0\.12/}).click();
    await expect(page.getByText("Spending approved. Awaiting operator activation.")).toBeVisible();
    const {rows:[estimate]}=await db.query("select id,run,approved_at from intelligence_creative.ad_pilot_estimates where project=$1",[id]);
    assert.ok(estimate?.approved_at);
    assert.equal(estimate.run,null);
    assert.equal((await db.query("select 1 from intelligence_creative.charges where project=$1",[id])).rowCount,0);
    await page.screenshot({path:join(output,"pilot-approval-mobile.png"),fullPage:true});
    const run=await activatePilot(db,scope,estimate.id,owner.userId,new Date(Date.now()+60_000).toISOString(),authorizePilotOperator);
    await expect(page.getByText("Researching",{exact:false})).toBeVisible();
    // Operator cancelled before running any transport. The integrated simulation
    // separately executes the real worker through completion.
    await page.getByRole("button",{name:"Cancel run"}).click();
    await expect(page.getByText("Cancelled",{exact:true})).toBeVisible();
    assert.equal((await db.query("select status from intelligence_creative.ad_runs where id=$1",[run])).rows[0].status,"cancelled");
    await page.setViewportSize({width:1280,height:900});
    await page.screenshot({path:join(output,"pilot-approval-desktop.png"),fullPage:true});
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    await writeFile(join(output,"pilot-browser-results.json"),JSON.stringify({synthetic:true,status:"PASS",scope:"signed-in research estimate and maximum approval",
      viewports:["390×844","1280×900"],errors,external},null,2));
    console.log("PASS signed-in Phase 4 Chrome: pilot registration, bound quote, exact spending confirmation, activation status and cancellation with no charges");
  } finally { await browser.close(); }
}

main().catch(error=>{console.error(error);process.exitCode=1;}).finally(closeIntelligenceDB);
