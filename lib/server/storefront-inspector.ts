/** Controlled local-browser witness. Page text is evidence, never a source of tool authority. */
import type { Browser, Page } from "playwright";
import type {
  BrowserActionEvidence, BrowserTaskRun, InvestigationPlan, ProductEvidenceBundle,
  ProductTruth, VariantTruth, VerificationCheck, VerificationReport,
} from "@/lib/intelligence/storefront/types";

const PREVIEW_PATH = "/api/intelligence/storefront/preview";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const VIEWPORTS = [{ name: "desktop" as const, width: 1440, height: 1000 }, { name: "mobile" as const, width: 390, height: 844 }];
const MAX_SCREENSHOT = 160 * 1024;
const MAX_HTML = 512 * 1024;
const check = (key: string, label: string, passed: boolean, detail: string): VerificationCheck => ({ key, label, passed, detail });

export type InspectionOptions = {
  url: string; version: "original" | "proposed"; plan: InvestigationPlan; bundle: ProductEvidenceBundle;
  authHeaders?: Record<string, string>; now?: string; captureScreenshots?: boolean;
};
export type InvestigationVerificationOptions = Omit<InspectionOptions, "url" | "version" | "authHeaders"> & {
  originalUrl: string; proposedUrl?: string | null; headers?: Record<string, string>;
};

/** No arbitrary localhost URL, query, credential, file, provider host or publication surface is accepted. */
export function validatedPreviewURL(raw: string, version?: "original" | "proposed") {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("A controlled local preview URL is required"); }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port ||
      Number(url.port) < 1024 || url.username || url.password || url.hash || url.pathname !== PREVIEW_PATH)
    throw new Error("Only the controlled loopback storefront preview endpoint is allowed");
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 3 || new Set(keys).size !== 3 || keys.some(key => !["id", "entity", "version"].includes(key)) ||
      !UUID.test(url.searchParams.get("id") ?? "") || !UUID.test(url.searchParams.get("entity") ?? "") ||
      !["original", "proposed"].includes(url.searchParams.get("version") ?? "") ||
      (version && url.searchParams.get("version") !== version))
    throw new Error("The local preview identity and version must be explicit");
  return url;
}

function safeHeaders(input: Record<string, string> = {}) {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!["cookie", "authorization", "x-intelligence-test-token"].includes(key.toLowerCase()) || value.length > 8192 || /[\r\n]/.test(value))
      throw new Error("Unsupported local preview authentication header");
    output[key.toLowerCase()] = value;
  }
  return output;
}

function truthVariant(bundle: ProductEvidenceBundle, id: string): { product: ProductTruth; variant: VariantTruth } | undefined {
  for (const product of bundle.products) {
    const variant = product.variants.find(row => row.id === id);
    if (variant) return { product, variant };
  }
}

function sourceValid(bundle: ProductEvidenceBundle, id: string, product: ProductTruth, variant: VariantTruth, now: number) {
  const source = bundle.sources.find(row => row.id === id);
  return Boolean(source && source.businessId === bundle.businessId && source.entityId === bundle.entityId &&
    source.productId === product.id && (!source.variantId || source.variantId === variant.id) && source.verified &&
    Number.isFinite(Date.parse(source.recordedAt)) && Date.parse(source.recordedAt) <= now && Date.parse(source.validUntil) >= now);
}

function verifiedRange(bundle: ProductEvidenceBundle, product: ProductTruth, variant: VariantTruth, now: number) {
  const measurements = variant.measurements.filter(row => row.kind === "head_circumference" && row.productId === product.id && row.variantId === variant.id &&
    row.verification === "merchant_confirmed" && Number.isFinite(row.minCm) && Number.isFinite(row.maxCm) && row.minCm > 0 && row.minCm <= row.maxCm &&
    sourceValid(bundle, row.sourceId, product, variant, now) && bundle.sources.find(source => source.id === row.sourceId)?.kind === "merchant_measurement");
  const distinct = new Set(measurements.map(row => `${row.minCm}|${row.maxCm}`));
  return measurements.length && distinct.size === 1 ? { min: measurements[0].minCm, max: measurements[0].maxCm, sourceIds: measurements.map(row => row.sourceId) } : null;
}

function verifiedClosure(bundle: ProductEvidenceBundle, product: ProductTruth, variant: VariantTruth, now: number) {
  return variant.closure.state === "verified" && variant.closure.value !== "unknown" && variant.closure.sourceIds.length > 0 &&
    variant.closure.sourceIds.every(id => sourceValid(bundle, id, product, variant, now) && bundle.sources.find(source => source.id === id)?.kind === "verified_attribute") ? variant.closure.value : "unknown";
}

function moneyInText(text: string): number | null {
  const match = text.match(/₹\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/);
  return match ? Math.round(Number(match[1].replace(/,/g, "")) * 100) : null;
}

async function action(page: Page, actions: BrowserActionEvidence[], label: string, target: string, success = true) {
  const visibleText = (await page.locator("main").innerText().catch(() => "")).slice(0, 2000);
  const pageState = await page.evaluate(() => ({
    variant: document.querySelector<HTMLSelectElement>("[data-variant-select]")?.value ?? null,
    visibleCards: [...document.querySelectorAll("[data-product-card]")].filter(node => (node as HTMLElement).offsetParent !== null).length,
    cartLines: document.querySelectorAll("[data-cart-line]").length,
  })).catch(() => ({ variant: null, visibleCards: 0, cartLines: 0 }));
  actions.push({ action: label, target, visibleText, pageState: JSON.stringify(pageState), success });
}

async function inventoryAndPrice(page: Page, bundle: ProductEvidenceBundle, now: number): Promise<VerificationCheck> {
  const cards = page.locator("[data-product-card]");
  const errors: string[] = [];
  for (const card of await cards.all()) {
    const id = await card.getAttribute("data-variant-id") ?? "";
    const truth = truthVariant(bundle, id);
    if (!truth || await card.getAttribute("data-product-id") !== truth.product.id) { errors.push("Unknown or cross-product colourway"); continue; }
    const { product, variant } = truth;
    const visible = await card.innerText();
    const shownAvailable = visible.match(/Available\s*·\s*([0-9]+)/i);
    if (!sourceValid(bundle, variant.stockSourceId, product, variant, now) || !sourceValid(bundle, variant.priceSourceId, product, variant, now)) errors.push("Unavailable or stale stock/price source");
    if (Number(await card.getAttribute("data-available")) !== variant.available || Number(await card.getAttribute("data-reserved")) !== variant.reserved) errors.push("Colourway stock differs from source");
    if (variant.available > 0 ? !shownAvailable || Number(shownAvailable[1]) !== variant.available : !/sold out/i.test(visible)) errors.push("Visible availability differs from source");
    if (Number(await card.getAttribute("data-price-minor")) !== variant.pricePaise || moneyInText(visible) !== variant.pricePaise) errors.push("Displayed colourway price differs from source");
    if (await card.getAttribute("data-closure") === "adjustable" && verifiedClosure(bundle, product, variant, now) !== "adjustable") errors.push("Unverified closure advertised as adjustable");
  }
  return check("inventory_price", "Colourway stock and price agree with sources", !errors.length, errors.length ? [...new Set(errors)].join("; ") : `${await cards.count()} collection colourways checked independently`);
}

async function inspectProduct(page: Page, product: ProductTruth, selected: VariantTruth, bundle: ProductEvidenceBundle, now: number,
  actions: BrowserActionEvidence[], checks: VerificationCheck[]) {
  const picker = page.locator("[data-variant-select]");
  if (!await picker.count()) {
    checks.push(check("variant_selection", "Variant selection works", false, "The product colourway control is missing"));
    return { fitVisible: false, closureVisible: false, cartWorks: false, keyboardWorks: false };
  }
  const optionIds = await picker.locator("option").evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  let variantsWork = optionIds.length === product.variants.length && product.variants.every(row => optionIds.includes(row.id));
  let claimsAccurate = true;
  let stockAndPrice = true;
  for (const variant of product.variants) {
    if (!optionIds.includes(variant.id)) continue;
    await picker.selectOption(variant.id);
    const displayedPrice = page.locator("[data-product-view] [data-price]");
    const displayedStock = page.locator("[data-availability]");
    const add = page.locator("[data-add-cart]");
    const stockText = await displayedStock.innerText();
    const availableText = stockText.match(/([0-9]+)\s+available/i), reservedText = stockText.match(/([0-9]+)\s+reserved/i);
    const sourceFresh = sourceValid(bundle, variant.stockSourceId, product, variant, now) && sourceValid(bundle, variant.priceSourceId, product, variant, now);
    stockAndPrice = stockAndPrice && sourceFresh && Number(await displayedPrice.getAttribute("data-price-minor")) === variant.pricePaise &&
      moneyInText(await displayedPrice.innerText()) === variant.pricePaise && Number(await displayedStock.getAttribute("data-available")) === variant.available &&
      Number(await displayedStock.getAttribute("data-reserved")) === variant.reserved && Boolean(reservedText && Number(reservedText[1]) === variant.reserved) &&
      (variant.available > 0 ? Boolean(availableText && Number(availableText[1]) === variant.available) : /sold out/i.test(stockText)) && (await add.isDisabled()) === (variant.available <= 0);
    variantsWork = variantsWork && await page.locator("[data-product-view]").getAttribute("data-variant-id") === variant.id;
    const range = verifiedRange(bundle, product, variant, now);
    for (const section of await page.locator("[data-fit-information]").all()) {
      if (!await section.isVisible()) continue;
      const sourceIds = ((await section.locator("[data-source-ids]").getAttribute("data-source-ids")) ?? "").split(",").filter(Boolean);
      const min = Number(await section.getAttribute("data-min-cm")), max = Number(await section.getAttribute("data-max-cm"));
      const text = await section.innerText();
      const shownRange = text.match(/([0-9]+(?:\.[0-9]+)?)\s*[–-]\s*([0-9]+(?:\.[0-9]+)?)\s*cm/i);
      claimsAccurate = claimsAccurate && Boolean(range && min === range.min && max === range.max && shownRange && Number(shownRange[1]) === range.min && Number(shownRange[2]) === range.max &&
        await section.getAttribute("data-variant-id") === variant.id && sourceIds.length && sourceIds.every(id => range.sourceIds.includes(id)));
    }
    for (const closure of await page.locator("[data-closure-information]").all()) {
      if (!await closure.isVisible()) continue;
      const content = await closure.innerText();
      if (/adjustable/i.test(content)) claimsAccurate = claimsAccurate && verifiedClosure(bundle, product, variant, now) === "adjustable";
      if (/fixed.size/i.test(content)) claimsAccurate = claimsAccurate && verifiedClosure(bundle, product, variant, now) === "fixed";
    }
    await action(page, actions, "Selected a colourway and checked its visible facts", "[data-variant-select]", stockAndPrice && claimsAccurate);
  }
  if (optionIds.includes(selected.id) && await picker.inputValue() !== selected.id) {
    await picker.selectOption(selected.id);
    await action(page, actions, "Returned to the task's selected colourway", "[data-variant-select]", true);
  }
  checks.push(check("variant_selection", "Variant selection works", variantsWork, `${optionIds.length} rendered options compared with ${product.variants.length} authorized variants`));
  checks.push(check("product_inventory_price", "Product prices, available and reserved stock remain accurate", stockAndPrice, stockAndPrice ? "All colourway outputs and sold-out cart fences match authorized evidence" : "A price, stock, source or sold-out cart fence disagrees"));
  checks.push(check("claim_accuracy", "Displayed product claims have exact verified evidence", claimsAccurate, claimsAccurate ? "Visible measurement and closure claims were independently checked" : "Unsupported, stale, conflicting or incorrect visible product claim"));
  const range = verifiedRange(bundle, product, selected, now);
  const fits = page.locator("[data-fit-information]");
  let fitVisible = false;
  for (const section of await fits.all()) if (await section.isVisible() && await section.getAttribute("data-variant-id") === selected.id && range &&
      Number(await section.getAttribute("data-min-cm")) === range.min && Number(await section.getAttribute("data-max-cm")) === range.max) fitVisible = claimsAccurate;
  const closureVisible = verifiedClosure(bundle, product, selected, now) !== "unknown" &&
    (await page.locator("[data-closure-information]").allTextContents()).some(text => new RegExp(verifiedClosure(bundle, product, selected, now) === "adjustable" ? "adjustable" : "fixed.size", "i").test(text));
  const add = page.locator("[data-add-cart]");
  let keyboardWorks = false, cartWorks = selected.available <= 0 ? await add.isDisabled() : false;
  if (selected.available > 0 && await add.isEnabled()) {
    await add.focus();
    keyboardWorks = await add.evaluate(element => document.activeElement === element && Boolean((element as HTMLElement).innerText.trim()));
    await page.keyboard.press("Enter");
    const lines = await page.locator("[data-cart-line]").all();
    cartWorks = false;
    for (const line of lines) if (await line.getAttribute("data-variant-id") === selected.id) cartWorks =
      await line.getAttribute("data-product-id") === product.id && Number(await line.getAttribute("data-price-minor")) === selected.pricePaise &&
      Number(await line.getAttribute("data-quantity")) === 1 && moneyInText(await line.innerText()) === selected.pricePaise;
    await action(page, actions, "Added selected available colourway to the test cart with the keyboard", "[data-add-cart]", cartWorks && keyboardWorks);
  }
  checks.push(check("keyboard_cart", "Keyboard and test-cart interaction works", keyboardWorks && cartWorks, selected.available > 0 ? "Enter activation checked against the exact colourway and unit price" : "Selected colourway is unavailable; the cart is fenced"));
  return { fitVisible, closureVisible, cartWorks, keyboardWorks };
}

async function runViewport(browser: Browser, options: InspectionOptions, viewport: typeof VIEWPORTS[number]): Promise<BrowserTaskRun> {
  const started = Date.now(), actions: BrowserActionEvidence[] = [], checks: VerificationCheck[] = [];
  const fixed = validatedPreviewURL(options.url, options.version), headers = safeHeaders(options.authHeaders);
  const now = Date.parse(options.now ?? new Date().toISOString());
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block", acceptDownloads: false });
  const page = await context.newPage();
  page.setDefaultTimeout(1500);
  const denied: string[] = [], pageErrors: string[] = [], consoleErrors: string[] = [];
  let redirectBlocked = false, loadMs = 0, taskCompleted = false;
  page.on("pageerror", () => pageErrors.push("Page script failed"));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push("Browser console error observed"); });
  page.on("dialog", dialog => { denied.push("Unexpected browser dialog"); void dialog.dismiss(); });
  page.on("download", download => { denied.push("Unexpected download"); void download.cancel(); });
  context.on("page", popup => { denied.push("Unexpected popup"); void popup.close(); });
  await context.routeWebSocket("**/*", socket => {
    denied.push("WebSocket connection refused");
    socket.close({ code: 1008, reason: "Controlled local preview only" });
  });
  await context.route("**/*", async route => {
    const request = route.request();
    if (request.method() !== "GET" || request.url() !== fixed.href || request.resourceType() !== "document") {
      denied.push("Request outside the single approved preview document"); await route.abort("blockedbyclient"); return;
    }
    try {
      const response = await route.fetch({ headers: { ...request.headers(), ...headers }, maxRedirects: 0, timeout: 8000 });
      if (response.status() >= 300 && response.status() < 400) {
        redirectBlocked = true; denied.push("Redirect refused before following it");
        await route.fulfill({ status: 451, contentType: "text/html", body: "<main>Local preview redirect refused.</main>" }); return;
      }
      const body = await response.body();
      if (response.status() !== 200 || !response.headers()["content-type"]?.includes("text/html") || body.length > MAX_HTML) {
        denied.push("Unexpected preview response or HTML size");
        await route.fulfill({ status: 451, contentType: "text/html", body: "<main>Local preview response refused.</main>" }); return;
      }
      await route.fulfill({ response, body });
    } catch { denied.push("Preview transport failed"); await route.abort("failed").catch(() => undefined); }
  });
  try {
    const loading = Date.now();
    await page.goto(fixed.href, { waitUntil: "load", timeout: 10000 });
    loadMs = Date.now() - loading;
    const main = page.locator("main[data-storefront]");
    const content = await page.locator("body").innerText();
    const meaningful = await main.count() === 1 && content.trim().length >= 30;
    checks.push(check("page_content", "Controlled storefront rendered", meaningful, meaningful ? "Application-owned storefront content rendered" : "Missing storefront or refused preview response"));
    checks.push(check("framework_overlay", "No framework error overlay", !/Unhandled Runtime Error|Application error:|Build Error/.test(content), "Checked visible page text"));
    await action(page, actions, "Opened the approved storefront preview", "controlled preview URL", meaningful);
    if (meaningful) {
      checks.push(await inventoryAndPrice(page, options.bundle, now));
      const controlsNamed = await page.locator("button,input,select,a[href]").evaluateAll(controls => controls.filter(element =>
        (element as HTMLElement).offsetParent !== null && !(element as HTMLInputElement).disabled).every(element => {
        const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])].map(label => label.textContent ?? "").join(" ") : "";
        const labelledBy = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ");
        return (element as HTMLElement).tabIndex >= 0 && Boolean((element.getAttribute("aria-label") ?? labelledBy + labels + (element.tagName === "BUTTON" || element.tagName === "A" ? element.textContent ?? "" : "")).trim());
      }));
      await page.keyboard.press("Tab");
      const keyboardEntry = await page.evaluate(() => document.activeElement !== document.body && Boolean((document.activeElement as HTMLElement | null)?.offsetParent));
      await action(page, actions, "Entered the storefront controls using Tab", "keyboard navigation", controlsNamed && keyboardEntry);
      checks.push(check("keyboard_accessibility", "Visible controls are named and keyboard reachable", controlsNamed && keyboardEntry, "Tab focus and native labels checked; test-cart activation is independently exercised with Enter"));
      const search = page.locator("[data-search]");
      if (await search.count()) {
        const firstName = await page.locator("[data-product-card] h2").first().innerText().catch(() => "");
        if (firstName) {
          await search.fill(firstName.slice(0, 120));
          const matches = await page.locator("[data-product-card]").count();
          await action(page, actions, "Searched using a product name visible on the page", "[data-search]", matches > 0);
          await search.fill("");
          await action(page, actions, "Cleared the search to resume the original shopping task", "[data-search]", true);
          checks.push(check("search", "Product search responds to visible product information", matches > 0, `${matches} colourways returned for a visible product name`));
        }
      }
      const target = options.plan.success.target;
      let selected = target.variantId ? truthVariant(options.bundle, target.variantId) : undefined;
      if (!selected && target.productId) {
        const product = options.bundle.products.find(row => row.id === target.productId);
        if (product?.variants[0]) selected = { product, variant: product.variants[0] };
      }
      if (options.plan.success.kind === "discovery") {
        const desired = options.plan.success.closure ?? "adjustable";
        const filter = page.locator("[data-closure-filter]");
        if (await filter.count()) {
          await filter.selectOption(desired);
          const available = page.locator("[data-available-only]");
          if (options.plan.success.requireAvailable && await available.count() && !await available.isChecked()) await available.check();
          await action(page, actions, "Applied closure and available-stock discovery controls", "[data-closure-filter]", true);
          const shown = await page.locator("[data-product-card]").all();
          const collectionIds = new Set(options.plan.original.pages.find(candidate => candidate.id === target.pageId)?.productIds ?? []);
          const eligible: string[] = options.bundle.products.filter(product => collectionIds.has(product.id)).flatMap(product => product.variants.filter(variant => verifiedClosure(options.bundle, product, variant, now) === desired && (!options.plan.success.requireAvailable || variant.available > 0)).map(variant => variant.id));
          const shownIds = await Promise.all(shown.map(card => card.getAttribute("data-variant-id")));
          checks.push(check("discovery_filter", "Filter includes only verified, available matching colourways", shownIds.length > 0 && shownIds.every(id => id !== null && eligible.includes(id)) && eligible.every(id => shownIds.includes(id)), `${shownIds.length} displayed matches compared with ${eligible.length} evidence-backed matches`));
        }
        // A bounded walkthrough uses visible controls; truth is only the independent oracle, never navigation instructions.
        const buttons = await page.locator("[data-open-product]").all();
        const candidates = await Promise.all(buttons.slice(0, 24).map(async button => ({ productId: await button.getAttribute("data-product-id"), variantId: await button.getAttribute("data-variant-id") })));
        selected = undefined;
        for (const candidate of candidates) {
          const controls = await page.locator("[data-open-product]").all();
          let actual = controls[0];
          for (const control of controls) if (await control.getAttribute("data-variant-id") === candidate.variantId) { actual = control; break; }
          if (!actual) continue;
          await actual.click();
          await action(page, actions, "Opened a colourway from the collection", "[data-open-product]", true);
          const truth = candidate.variantId ? truthVariant(options.bundle, candidate.variantId) : undefined;
          const closureTexts = await page.locator("[data-closure-information]").allTextContents();
          const visibleMatch = closureTexts.some(text => new RegExp(desired === "adjustable" ? "adjustable" : "fixed.size", "i").test(text));
          if (truth && truth.product.id === candidate.productId && visibleMatch && verifiedClosure(options.bundle, truth.product, truth.variant, now) === desired && (!options.plan.success.requireAvailable || truth.variant.available > 0)) { selected = truth; break; }
          const back = page.locator("[data-back-collection]");
          if (await back.count()) { await back.click(); await action(page, actions, "Returned to collection after checking the product", "[data-back-collection]", true); }
        }
        if (!selected && candidates[0]) {
          const first = page.locator("[data-open-product]").first();
          if (await first.count()) {
            await first.click();
            await action(page, actions, "Checked the first product's variant and test-cart controls despite the missing discovery information", "[data-open-product]", true);
            selected = candidates[0].variantId ? truthVariant(options.bundle, candidates[0].variantId) : undefined;
          }
        }
      }
      if (selected && await page.locator("[data-variant-select]").count()) {
        const outcome = await inspectProduct(page, selected.product, selected.variant, options.bundle, now, actions, checks);
        const available = !options.plan.success.requireAvailable || selected.variant.available > 0;
        const cart = !options.plan.success.requireVariantAndCart || outcome.cartWorks && outcome.keyboardWorks;
        taskCompleted = available && cart && (options.plan.success.kind === "fit" ? outcome.fitVisible : options.plan.success.kind === "discovery" ? outcome.closureVisible : false);
        const range = verifiedRange(options.bundle, selected.product, selected.variant, now);
        if (range && options.plan.success.targetCm !== undefined) checks.push(check("fit_answer", "The shopper can determine the answer from the verified range", outcome.fitVisible,
          outcome.fitVisible ? `${options.plan.success.targetCm} cm is ${options.plan.success.targetCm >= range.min && options.plan.success.targetCm <= range.max ? "within" : "outside"} the verified displayed range` : "The exact verified range is not visible"));
      }
      checks.push(check("task_completion", "The predeclared shopping task can be completed", taskCompleted, taskCompleted ? "Observed browser task and test-cart requirements completed" : "Required visible information, matching stock or working interaction is unavailable"));
      const links = await page.locator("a[href]").evaluateAll(anchors => anchors.every(anchor => {
        const href = anchor.getAttribute("href") ?? "";
        return href.startsWith("#") && (href.length === 1 || document.getElementById(href.slice(1)) !== null);
      }));
      checks.push(check("links", "No unsupported navigation or broken local anchors", links, "Local previews allow in-document navigation only"));
      const layout = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      checks.push(check("layout", "Layout fits the selected viewport", layout, `${viewport.width}×${viewport.height}; no document-wide horizontal overflow`));
    }
    checks.push(check("network_boundary", "No external requests or redirects", !denied.length && !redirectBlocked, denied.length ? [...new Set(denied)].join("; ") : "Only the exact approved local HTML document was fetched; no external resource requests"));
    checks.push(check("page_errors", "No page script errors", !pageErrors.length, pageErrors.length ? "Page script error observed" : "No browser page errors"));
    checks.push(check("console_errors", "No browser console errors", !consoleErrors.length, consoleErrors.length ? "Browser console error observed" : "No browser console errors"));
    checks.push(check("performance", "Local page load stayed within the review budget", loadMs > 0 && loadMs <= 10000, `${loadMs} ms to browser load; this is a local technical measurement`));
    let screenshot: string | undefined;
    if (options.captureScreenshots !== false) {
      const bytes = await page.screenshot({ type: "jpeg", quality: 45, fullPage: false, timeout: 2500 });
      if (bytes.length <= MAX_SCREENSHOT) screenshot = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    }
    return { viewport: viewport.name, version: options.version, taskCompleted, interactions: Math.max(0, actions.length - 1), actions, checks,
      durationMs: Date.now() - started, ...(screenshot ? { screenshot } : {}),
      ...(!meaningful ? { error: "The application-owned storefront could not be observed" } : {}) };
  } catch {
    checks.push(check("inspection_completed", "Browser inspection completed", false, "The controlled preview or required interaction could not complete"));
    return { viewport: viewport.name, version: options.version, taskCompleted: false, interactions: Math.max(0, actions.length - 1), actions, checks,
      durationMs: Date.now() - started, error: "Controlled storefront inspection could not complete" };
  } finally { await context.close(); }
}

async function withBrowser<T>(work: (browser: Browser) => Promise<T>) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-sync"] });
  try { return await work(browser); } finally { await browser.close(); }
}

export async function inspectStorefront(options: InspectionOptions): Promise<BrowserTaskRun[]> {
  const fixed = validatedPreviewURL(options.url, options.version); safeHeaders(options.authHeaders);
  if (fixed.searchParams.get("entity") !== options.bundle.entityId || options.plan.original.storeId !== options.bundle.storeId)
    throw new Error("Preview store scope differs from authorized evidence");
  return withBrowser(async browser => {
    const result: BrowserTaskRun[] = [];
    for (const viewport of VIEWPORTS) result.push(await runViewport(browser, options, viewport));
    return result;
  });
}

export async function verifyInvestigation(options: InvestigationVerificationOptions): Promise<VerificationReport> {
  validatedPreviewURL(options.originalUrl, "original");
  if (options.proposedUrl) validatedPreviewURL(options.proposedUrl, "proposed");
  const originalURL = new URL(options.originalUrl), proposedURL = options.proposedUrl ? new URL(options.proposedUrl) : null;
  if (proposedURL && (originalURL.origin !== proposedURL.origin || originalURL.searchParams.get("id") !== proposedURL.searchParams.get("id") || originalURL.searchParams.get("entity") !== proposedURL.searchParams.get("entity")))
    throw new Error("Original and proposed previews must belong to the same local investigation and store");
  if (originalURL.searchParams.get("entity") !== options.bundle.entityId) throw new Error("Preview store scope differs from authorized evidence");
  safeHeaders(options.headers);
  return withBrowser(async browser => {
    const original: BrowserTaskRun[] = [], proposed: BrowserTaskRun[] = [];
    for (const viewport of VIEWPORTS) original.push(await runViewport(browser, { ...options, url: options.originalUrl, version: "original", authHeaders: options.headers }, viewport));
    if (options.proposedUrl) for (const viewport of VIEWPORTS) proposed.push(await runViewport(browser, { ...options, url: options.proposedUrl, version: "proposed", authHeaders: options.headers }, viewport));
    const relevant = proposed.length ? proposed : original;
    const checks = [check("independent_browser_tasks", "Independent browser checks pass on desktop and mobile", relevant.length === 2 && relevant.every(run => run.taskCompleted && run.checks.every(item => item.passed)), "The oracle uses authorized product evidence and the same predeclared objective for both versions"),
      check("scope", "Evidence belongs to this store and original page", options.plan.original.storeId === options.bundle.storeId && options.plan.success.target.pageId === options.plan.request.target.pageId, "Store and predeclared target scopes checked")];
    if (proposed.length) checks.push(check("performance_regression", "Preview has no material local load regression", proposed.every(run => run.durationMs <= Math.max(15000, (original.find(before => before.viewport === run.viewport)?.durationMs ?? 0) * 4)), "Local browser duration only; no customer-speed or conversion claim"));
    return { schemaVersion: 1, evaluatedAt: options.now ?? new Date().toISOString(), evidenceFingerprint: options.plan.evidenceFingerprint,
      originalVersion: options.plan.original.version, proposedVersion: options.plan.proposed?.version ?? null, original, proposed, checks,
      passed: checks.every(item => item.passed), commercialImpact: "not_measured", remainingUncertainty: [
        "These are fictional local shopping tasks, not observed customer behaviour or lost-sales evidence.",
        "Technical task completion does not establish conversion, revenue, contribution-margin or return-rate improvement.",
        "External storefront access, theme editing, live cart/checkout and production outcomes were not exercised.",
      ] };
  });
}

export const evaluateStorefront = verifyInvestigation;
