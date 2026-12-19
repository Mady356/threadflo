import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { branch, product, profileId } from "./intelligence-phase1-fixture";

const expect=playwrightExpect.configure({timeout:45_000});

async function main() {
  const output = process.env.THREADFLO_CREATIVE_OUTPUT;
  const origin = new URL(process.env.THREADFLO_CREATIVE_BROWSER_URL ?? "http://localhost:3201");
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
    await page.getByRole("button",{name:"Start advertising research"}).click();
    await expect(page.getByRole("heading",{name:"Creative concepts"})).toBeVisible();
    await expect(page.getByRole("heading",{name:"A study in lines"})).toBeVisible();
    await page.getByText("Research evidence and open questions").click();
    await expect(page.getByText("Synthetic public creative note")).toBeVisible();
    await page.screenshot({path:join(output,"advertising-research.png"),fullPage:true});
    await page.getByRole("button",{name:"Choose Give the details a turn"}).click();
    await page.getByText("I approve the exact headline and caption for this concept.").click();
    await page.getByRole("button",{name:"Produce PNG and MP4"}).click();
    await expect(page.getByText("Resolve the flagged product changes in the affected scenes.")).toBeVisible();
    await expect(page.getByRole("button",{name:"Approve finished exports"})).toBeDisabled();
    await page.getByText("Scene evaluation and revisions").click();
    await page.getByLabel("Scene to replace").selectOption("1");
    await page.getByLabel("Revision reason").fill("Replace the defective product motion with the approved photo.");
    await page.getByRole("button",{name:"Replace selected scene"}).click();
    await expect(page.getByText("Resolve the flagged product changes in the affected scenes.")).toHaveCount(0);
    const review=page.locator("form").filter({has:page.getByRole("heading",{name:"Review the finished image and video"})});
    await expect(review).toBeVisible();
    await expect(page.getByRole("link",{name:/Download MP4/})).toHaveCount(0);
    for (const box of await review.getByRole("checkbox").all()) await box.check();
    await page.getByRole("button",{name:"Approve finished exports"}).click();
    await expect(page.getByText("Finished outputs approved")).toBeVisible();
    const downloads = [];
    for (const name of ["PNG","MP4"]) {
      const [download] = await Promise.all([page.waitForEvent("download"),page.getByRole("link",{name:new RegExp(`Download ${name}`)}).click()]);
      const file = join(output,`browser-accepted.${name.toLowerCase()}`);
      await download.saveAs(file);
      assert.ok((await readFile(file)).length > 4000);
      downloads.push(file);
    }
    await page.setViewportSize({width:1280,height:900});
    await expect(page.getByText("Finished outputs approved")).toBeVisible();
    await expect(page.getByRole("link",{name:/Download MP4/})).toBeVisible();
    await page.screenshot({path:join(output,"advertising-finished.png"),fullPage:true});
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    await writeFile(join(output,"browser-results.json"),JSON.stringify({synthetic:true,status:"PASS",origin:origin.origin,
      viewports:["390×844","1280×900"],errors,external,downloads},null,2)+"\n");
    console.log("PASS signed-in Phase 3 browser: objective, evidence, distinct concepts, rejected motion, targeted replacement, exact approval, PNG and MP4");
  } finally { await browser.close(); }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
