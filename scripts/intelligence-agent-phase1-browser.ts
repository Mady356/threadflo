import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { branch, product, profileId } from "./intelligence-phase1-fixture";

async function main() {
  const output = process.env.THREADFLO_CREATIVE_OUTPUT;
  const origin = new URL(process.env.THREADFLO_CREATIVE_BROWSER_URL ?? "http://localhost:3197");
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
    await page.getByRole("button",{name:"Prepare customer reply",exact:true}).click();
    await page.getByRole("button",{name:"Send question",exact:true}).click();
    await expect(page.getByText("Prepared customer reply",{exact:true})).toBeVisible();
    const reply = page.locator(".in-product-reply");
    await expect(reply).toContainText("The main colour is green.");
    await expect(reply.locator("..")).not.toContainText(/satin|black|white/i);
    await reply.getByText("Sources and missing information").click();
    await expect(reply).toContainText("Passport revision 7");
    await expect(reply).toContainText("Conflicting observations");
    await expect(reply.getByRole("link",{name:"Open source passport"})).toHaveAttribute("href",`/products/${product}/passport`);
    await page.screenshot({path:join(output,"staff-reply-mobile.png")});
    await reply.getByRole("button",{name:"Copy reply"}).click();
    await expect(reply.getByRole("status")).toHaveText("Reply copied.");
    assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/green/);
    await page.reload();
    await expect(page.getByText("Prepared customer reply",{exact:true})).toBeVisible();
    await page.getByRole("link",{name:"Create creative project"}).click();
    await expect(page.getByRole("heading",{name:"Creative project",exact:true})).toBeVisible();
    await page.getByLabel("Headline",{exact:true}).fill("Field Cap");
    await page.getByLabel("Caption",{exact:true}).fill("A study in green");
    await page.getByLabel("Intended use",{exact:true}).fill("Fixture product introduction");
    await page.getByLabel("Product images",{exact:true}).setInputFiles([join(output,"inputs/cap-front.png"),join(output,"inputs/cap-side.png")]);
    await page.getByLabel("Logo",{exact:true}).setInputFiles(join(output,"inputs/fixture-logo.png"));
    await page.getByRole("checkbox",{name:/I have approval to use these images/}).check();
    await page.getByRole("button",{name:"Create candidate"}).click();
    await expect(page.getByText("Candidate completed",{exact:true})).toBeVisible();
    await page.getByLabel("Review note").fill("Show two angles in the caption.");
    await page.getByRole("button",{name:"Reject candidate"}).click();
    await expect(page.getByText("Candidate completed · rejected")).toBeVisible();
    await page.getByLabel("Revised caption").fill("Green, from two angles");
    await page.getByRole("button",{name:"Create revision"}).click();
    await expect(page.getByRole("heading",{name:"Revision 2"})).toBeVisible();
    await page.getByRole("button",{name:"Approve candidate"}).click();
    await page.getByRole("button",{name:"Render PNG and MP4"}).click();
    const image = page.getByRole("link",{name:/Download PNG/});
    await expect(image).toBeVisible();
    const downloads = [];
    for (const name of ["PNG","MP4"]) {
      const [download] = await Promise.all([page.waitForEvent("download"),page.getByRole("link",{name:new RegExp(`Download ${name}`)}).click()]);
      const file = join(output,`browser-accepted.${name.toLowerCase()}`);
      await download.saveAs(file);
      assert.ok((await readFile(file)).length > 4000);
      downloads.push(file);
    }
    await page.setViewportSize({width:1280,height:900});
    await expect(page.getByText(/Export completed/)).toBeVisible();
    await page.getByText("Review history").click();
    await expect(page.getByText(/Revision 1 · rejected/)).toBeVisible();
    await page.screenshot({path:join(output,"creative-export-desktop.png"),fullPage:true});
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    await writeFile(join(output,"browser-results.json"),JSON.stringify({synthetic:true,status:"PASS",origin:origin.origin,
      viewports:["390×844","1280×900"],clipboardVerified:true,errors,external,downloads},null,2)+"\n");
    console.log("PASS signed-in fixture browser: product reply, source details, clipboard, reload, reject/revise/approve, PNG and MP4 downloads");
  } finally { await browser.close(); }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
