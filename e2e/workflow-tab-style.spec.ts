import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("Purchase-style workflow tabs survive late legacy CSS", async ({page,baseURL}) => {
  test.skip(!process.env.THREADFLO_PRODUCTION_TEST_TOKEN,"Requires the isolated local fixture server");
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await page.goto(`/api/dev/local-session?token=${process.env.THREADFLO_PRODUCTION_TEST_TOKEN}&next=/production`);
  for(const [route,selector,legacy] of [
    ["production",".pr-tabs","production/production.css"],
    ["sales",".sv-filters","sales/sales.css"],
  ]) {
    await page.goto(`/${route}`);
    const tabs=page.locator(selector);
    await expect(tabs.locator("button").first()).toBeVisible();
    // Deliberately load the old module rules last, as can happen on navigation.
    await page.addStyleTag({content:await readFile(`components/threadflo/${legacy}`,"utf8")});
    for(const width of [360,390,1440]) {
      await page.setViewportSize({width,height:844});
      await expect(tabs).toHaveCSS("border-top-width","0px");
      await expect(tabs).toHaveCSS("border-radius","0px");
      await expect(tabs).toHaveCSS("border-bottom-color","rgb(230, 229, 223)");
      const active=tabs.locator('[aria-pressed="true"]');
      await expect(active).toHaveCSS("background-color","rgba(0, 0, 0, 0)");
      await expect(active).toHaveCSS("color","rgb(92, 120, 173)");
      await expect(active).toHaveCSS("border-bottom-color","rgb(97, 123, 176)");
      await expect(active).toHaveCSS("font-size","12px");
      await expect(active).toHaveCSS("font-weight","600");
      if(route==="production") {
        await expect(page.locator(".pr-workspace")).toHaveCSS("background-color","rgb(250, 250, 248)");
        await expect(page.locator(".pr-workspace")).toHaveCSS("border-top-width","0px");
        await expect(page.getByLabel("Current business location")).toHaveCSS("font-size","12px");
        await page.screenshot({path:`/private/tmp/threadflo-tab-style-${width}.png`});
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    await tabs.locator("button").last().click();
    await expect(tabs.locator("button").last()).toHaveAttribute("aria-pressed","true");
    await expect(tabs.locator("button").last()).toHaveCSS("border-bottom-color","rgb(97, 123, 176)");
  }
});
