/** V3 rendered-style measurement: localhost fixtures only, no writes. Not visual acceptance on its own. */
const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { initialStore } = require("./fixtures/design-fidelity.cjs");

const base = process.env.FINAL_TEST_BASE || "http://localhost:3192";
const out = process.env.DESIGN_TEST_OUT || "/tmp/threadflo-v3-measure";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });

const routes = (process.env.V3_ROUTES || "/purchase,/production,/sales,/more").split(",");
const widths = (process.env.V3_WIDTHS || "320,360,390,430,1280").split(",").map(Number);
// V3 foundations (Figma 2974:371). Danger/focus/validation colours are preserved, so only report, never fail on them.
const palette = new Set(["rgb(246, 244, 242)", "rgb(255, 255, 255)", "rgb(26, 26, 46)", "rgb(104, 95, 109)", "rgb(229, 222, 231)", "rgb(139, 158, 196)", "rgb(226, 231, 239)", "rgb(128, 80, 15)", "rgb(255, 241, 220)", "rgba(0, 0, 0, 0)"]);

(async () => {
  const browser = await chromium.launch();
  const report = {};
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
    await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
    await context.addInitScript(({ store }) => {
      localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: "u-owner", email: "fixture@example.invalid", name: "Fixture owner", businessId: "demo-palki-2026", role: "owner", source: "development" }));
      if (!localStorage.getItem("satvaseekr_os_local_data_v1")) localStorage.setItem("satvaseekr_os_local_data_v1", JSON.stringify(store));
    }, { store: initialStore });
    const page = await context.newPage();
    for (const route of routes) {
      await page.goto(base + route, { waitUntil: "networkidle", timeout: 120000 });
      await page.waitForTimeout(500);
      const m = await page.evaluate((paletteList) => {
        const pal = new Set(paletteList);
        const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
        const els = [...document.querySelectorAll(".tf-app *, [class*=bridge] *")].filter(visible);
        const fonts = {}, sizes = {}, offColours = {}, smallTargets = [];
        for (const el of els) {
          const cs = getComputedStyle(el);
          const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (ownText) {
            const fam = cs.fontFamily.split(",")[0].replace(/"/g, "").trim();
            fonts[fam] = (fonts[fam] || 0) + 1;
            const key = `${cs.fontSize}/${cs.fontWeight}`;
            sizes[key] = (sizes[key] || 0) + 1;
            if (!pal.has(cs.color)) offColours[cs.color] = (offColours[cs.color] || 0) + 1;
          }
          if (!pal.has(cs.backgroundColor)) offColours["bg " + cs.backgroundColor] = (offColours["bg " + cs.backgroundColor] || 0) + 1;
          if (el.matches("button, a[href], [role=button], input, select") && !el.closest("[aria-hidden=true]")) {
            const r = el.getBoundingClientRect();
            if (r.height < 44 && r.width < 44) smallTargets.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
        const pick = (sel) => { const el = document.querySelector(sel); if (!el || !visible(el)) return null; const cs = getComputedStyle(el), r = el.getBoundingClientRect(); return { text: el.textContent.trim().slice(0, 40), font: `${cs.fontSize}/${cs.fontWeight} ${cs.fontFamily.split(",")[0]}`, h: Math.round(r.height), w: Math.round(r.width), radius: cs.borderRadius, bg: cs.backgroundColor, color: cs.color, x: Math.round(r.left) }; };
        return {
          h1: pick(".tf-app h1"),
          search: pick(".tf-app .tf-search, .tf-app [role=search], .tf-app input[type=search]"),
          primary: pick(".tf-app .tf-primary, .tf-app [data-variant=primary]"),
          header: pick(".tf-app .tf-approved-home-header, .tf-app .tf-task-header, .tf-app .more-task-header, .tf-app .wf-task-header, .tf-app .pr-header"),
          tab: pick(".tf-app .final-sales-tabs > [aria-current=page], .tf-app .production-home-tabs [aria-selected=true], .tf-app .pr-sections [aria-selected=true]"),
          groupLabel: pick(".tf-app .tf-more-group h2"),
          status: pick(".tf-app main [role=status], .tf-app section > [role=status]"),
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          fonts, sizes, offColours, smallTargets: [...new Set(smallTargets)].slice(0, 15),
        };
      }, [...palette]);
      report[`${route}@${width}`] = m;
      await page.screenshot({ path: `${out}/${route.replace(/\//g, "_") || "_root"}-${width}.png`, fullPage: false });
    }
    await context.close();
  }
  await browser.close();
  writeFileSync(`${out}/measure.json`, JSON.stringify(report, null, 2));
  for (const [k, v] of Object.entries(report)) console.log(k, "h1", v.h1?.font, "header", v.header?.h, "tab", v.tab?.font, v.tab?.h, "group", v.groupLabel?.font, "status x", v.status?.x, "search", v.search?.h, v.search?.radius, "overflowX", v.overflowX);
})().catch((e) => { console.error(e); process.exit(1); });
