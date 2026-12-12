import { createHash } from "node:crypto";
import type { Page } from "playwright";
import type { MeasurementObservation, PageObservation, ProductObservation, VariantObservation } from "@/lib/intelligence/storefront-v2/types";

export const stableId = (prefix: string, value: string) => `${prefix}-${createHash("sha256").update(value).digest("hex").slice(0, 20)}`;
export const pageVersion = (html: string) => createHash("sha256").update(html.replace(/nonce=["'][^"']+["']/g, "nonce=\"omitted\"")).digest("hex");

/** Only explicit visible currency declarations qualify; a bare dollar sign is intentionally absent. */
export function visibleCurrencyDeclarations(text: string): Array<{ currency: string; text: string }> {
  return text.split("\n").filter(line => /currenc|prices?|dollars?|rupees?|euros?|pounds?/i.test(line)).flatMap(line => [
    { currency: "USD", matches: /\b(?:USD|US dollars?|U\.S\. dollars?)\b/i.test(line) },
    { currency: "INR", matches: /\b(?:INR|Indian rupees?)\b/i.test(line) },
    { currency: "EUR", matches: /\b(?:EUR|euros?)\b/i.test(line) },
    { currency: "GBP", matches: /\b(?:GBP|British pounds?)\b/i.test(line) },
  ].filter(item => item.matches).map(item => ({ currency: item.currency, text: line.trim() })));
}

type RawControl = PageObservation["controls"][number] & { selector: string; formMethod?: string; formAction?: string; formSelector?: string; fieldName?: string; group?: string; pressed?: boolean; primary?: boolean };
type RawLink = PageObservation["links"][number] & { selector: string; context: string; area?: "content" | "navigation" | "aside" };
export type SemanticSnapshot = {
  url: string; canonical: string; heading: string; text: string; facts: string; title: string; description: string;
  kind: PageObservation["kind"]; links: RawLink[]; controls: RawControl[]; attributes: Record<string, string>;
  optionState: Record<string, string>; media: { url: string; alt: string }[]; viewportIssues: string[]; currencyHint?: string;
};

/** Semantic DOM only: no Threadflo attributes, hidden SKU contract or fixture identifiers. */
export async function semanticSnapshot(page: Page): Promise<SemanticSnapshot> {
  return page.evaluate(() => {
    const clean = (value: string | null | undefined, max = 18000) => (value ?? "").replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
    const visible = (element: Element) => {
      const style = getComputedStyle(element);
      const closed = element.closest("details:not([open])");
      if (closed && !closed.querySelector(":scope > summary")?.contains(element)) return false;
      return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0 && !element.closest("[hidden],[aria-hidden=true]");
    };
    const selector = (element: Element) => {
      const pieces: string[] = [];
      let node: Element | null = element;
      while (node && node !== document.documentElement && pieces.length < 12) {
        const tag = node.tagName.toLowerCase();
        const siblings = node.parentElement ? [...node.parentElement.children].filter(child => child.tagName === node!.tagName) : [];
        pieces.unshift(`${tag}:nth-of-type(${siblings.indexOf(node) + 1})`); node = node.parentElement;
      }
      return pieces.join(" > ");
    };
    const name = (element: Element) => {
      const labelIds = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
      const labelled = labelIds.map(id => document.getElementById(id)?.textContent ?? "").join(" ");
      const labels = "labels" in element ? [...((element as HTMLInputElement).labels ?? [])].map(label => {
        const copy = label.cloneNode(true) as Element; copy.querySelectorAll("input,select,textarea,button,svg").forEach(control => control.remove()); return copy.textContent ?? "";
      }).join(" ") : "";
      return clean(element.getAttribute("aria-label") || labelled || labels || element.getAttribute("placeholder") ||
        (["BUTTON", "SUMMARY"].includes(element.tagName) || element.getAttribute("role") === "button" ? element.textContent : "") ||
        (element.tagName === "INPUT" && /submit|button/.test((element as HTMLInputElement).type) ? (element as HTMLInputElement).value : "") || element.getAttribute("title"), 180);
    };
    const main = document.querySelector("main,[role=main]") ?? document.body;
    const primaryHeading = main.querySelector("h1");
    const productRegion = primaryHeading?.closest("article") || main;
    const inPrimaryRegion = (element: Element) => {
      const article = element.closest("article");
      return !element.closest("aside,[role=complementary],nav,footer") && (!article || article === productRegion) &&
        (!primaryHeading || Boolean(primaryHeading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) || element === primaryHeading);
    };
    const mainText = clean((main as HTMLElement).innerText);
    const currencyLines = clean(document.body.innerText).split("\n").filter(line => /\b(?:USD|US dollars?|U\.S\. dollars?|INR|Indian rupees?|EUR|euros?|GBP|British pounds?)\b/i.test(line) && /currenc|prices?|dollars?|rupees?|euros?|pounds?/i.test(line)).slice(0, 3);
    const currencies = new Set(currencyLines.flatMap(line => [
      /\b(?:USD|US dollars?|U\.S\. dollars?)\b/i.test(line) ? "USD" : "", /\b(?:INR|Indian rupees?)\b/i.test(line) ? "INR" : "",
      /\b(?:EUR|euros?)\b/i.test(line) ? "EUR" : "", /\b(?:GBP|British pounds?)\b/i.test(line) ? "GBP" : "",
    ].filter(Boolean)));
    const currencyHint = currencies.size === 1 ? [...currencies][0] : undefined;
    const text = clean([mainText, ...currencyLines.filter(line => !mainText.includes(line))].join("\n"));
    const facts = [...productRegion.querySelectorAll("p,output,dt,dd,td,th,span,strong,h1,h2,h3,summary")].filter(element => visible(element) && inPrimaryRegion(element) &&
      !element.closest("button,input,select,option,textarea,summary,[role=button],label,nav,del,s,strike") &&
      !element.querySelector("p,output,dt,dd,td,th,h1,h2,h3,button,input,select,textarea,summary,[role=button]"))
      .map(element => clean((element as HTMLElement).innerText, 1000)).filter(Boolean).join("\n").slice(0, 18000);
    const heading = clean(main.querySelector("h1")?.textContent || document.querySelector("h1")?.textContent || document.title, 200);
    const links = [...document.querySelectorAll("a[href]")].filter(visible).slice(0, 100).flatMap((link, index) => {
      const element = link as HTMLAnchorElement;
      let url: URL; try { url = new URL(element.href); } catch { return []; }
      if (!["http:", "https:"].includes(url.protocol)) return [];
      url.hash = "";
      const label = clean(element.getAttribute("aria-label") || element.innerText || element.querySelector("img")?.alt, 180);
      const structuredCard = element.closest("article,li,tr,[role=listitem]") as HTMLElement | null;
      let context = element.innerText;
      if (structuredCard && main.contains(structuredCard)) context = structuredCard.innerText;
      else if (main.contains(element)) {
        let candidate = element.parentElement;
        for (let depth = 0; candidate && candidate !== main && candidate !== document.body && depth < 3; depth++, candidate = candidate.parentElement) {
          if (candidate.matches("nav,footer,header")) break;
          if (candidate.querySelectorAll("a[href]").length <= 3 && /(?:₹|\$|€|£|\bINR\b|\bUSD\b)\s*[\d,]+/.test(candidate.innerText)) { context = candidate.innerText; break; }
        }
      }
      return label ? [{ id: `link-${index}`, text: label, url: url.href, role: "link", selector: selector(element),
        context: clean(context, 600), area: element.closest("aside,[role=complementary]") ? "aside" as const : element.closest("nav,header,footer") ? "navigation" as const : "content" as const }] : [];
    });
    const controls = [...document.querySelectorAll("button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=combobox]")].filter(visible).slice(0, 80).map((element, index) => {
      const input = element as HTMLInputElement;
      const tag = element.tagName.toLowerCase(), type = input.type || tag;
      const role = element.getAttribute("role") || (tag === "select" ? "combobox" : type === "checkbox" ? "checkbox" : type === "radio" ? "radio" : tag === "button" || tag === "summary" || type === "submit" ? "button" : "textbox");
      const form = input.form;
      const group = element.closest("fieldset,[role=group],[role=radiogroup],[role=tablist]");
      const sensitive = /^(?:password|email|tel|file)$/i.test(type) || /token|ticket|secret|password|authorization|session/i.test(input.name || "");
      return { id: `control-${index}`, role, name: name(element), type, selector: selector(element), value: sensitive ? undefined : input.value ?? "", disabled: Boolean(input.disabled),
        checked: ["checkbox", "radio"].includes(type) ? Boolean(input.checked) : undefined,
        options: tag === "select" ? [...(element as HTMLSelectElement).options].slice(0, 30).map(option => ({ value: option.value, label: clean(option.textContent, 100), disabled: option.disabled })) : undefined,
        formMethod: form?.method?.toUpperCase(), formAction: form?.action, formSelector: form ? selector(form) : undefined, fieldName: element.getAttribute("name") || undefined,
        group: clean(group?.getAttribute("aria-label") || group?.querySelector("legend")?.textContent, 100),
        pressed: element.getAttribute("aria-pressed") === "true" || element.getAttribute("aria-selected") === "true", primary: inPrimaryRegion(element) };
    });
    const attributes: Record<string, string> = {};
    let specificationRows = 0;
    for (const term of [...productRegion.querySelectorAll("dt")].filter(inPrimaryRegion)) {
      const definition = term.nextElementSibling;
      if (definition?.tagName === "DD" && visible(term) && visible(definition)) { attributes[clean(term.textContent, 80).toLowerCase()] ??= clean(definition.textContent, 400); specificationRows++; }
    }
    for (const row of [...productRegion.querySelectorAll("tr")].filter(inPrimaryRegion)) {
      const cells = [...row.querySelectorAll("th,td")].filter(visible);
      if (cells.length === 2 && !(row.querySelector("a[href]") && /(?:₹|\$|€|£|\bINR\b|\bUSD\b)\s*[\d,]+/.test((row as HTMLElement).innerText))) {
        attributes[clean(cells[0].textContent, 80).toLowerCase()] ??= clean(cells[1].textContent, 400); specificationRows++;
      }
    }
    for (const line of (facts || text).split("\n")) {
      const match = line.match(/^([A-Za-z][A-Za-z /&()-]{1,45}):\s*(.{1,400})$/);
      if (match) attributes[clean(match[1], 80).toLowerCase()] ??= clean(match[2], 400);
    }
    const optionState: Record<string, string> = {};
    const optionLabel = (label: string) => clean(label.replace(/\s*[—–|]\s*(?:(?:₹|\$|€|£|INR|USD|EUR|GBP)\s*\d|sold out|available|in stock).*$/i, "").replace(/\s*\((?:sold out|in stock|available)\)\s*$/i, ""), 120);
    for (const control of controls) if (control.primary && control.role === "combobox" && control.options) {
      const chosen = control.options.find(option => option.value === control.value);
      if (chosen && control.name) optionState[control.name.toLowerCase()] = optionLabel(chosen.label);
    }
    for (const radio of [...productRegion.querySelectorAll<HTMLInputElement>("input[type=radio]:checked")].filter(inPrimaryRegion)) {
      const label = name(radio); if (label) optionState[radio.name || "option"] = optionLabel(label);
    }
    const selectedLabel = attributes["selected option"] || attributes["selected variant"] || attributes["selected colour"] || attributes["selected color"];
    for (const control of controls) if (control.primary && control.role === "button" && control.fieldName && control.formMethod === "GET" && /variant|option|colou?r|finish|choice|size/i.test(control.fieldName)) {
      const selectedValue = new URL(location.href).searchParams.get(control.fieldName);
      if (selectedValue === control.value || !selectedValue && selectedLabel) optionState[control.fieldName] = optionLabel(selectedLabel || control.name.replace(/^(?:see|view|choose|select)\s+/i, ""));
    }
    for (const control of controls) if (control.primary && control.pressed && /colou?r|shade|tone|size|variant|finish|scent|capacity|option/i.test(control.group || control.name)) optionState[(control.group || "option").toLowerCase()] = optionLabel(control.name);
    const productControls = controls.some(control => control.primary && (/colour|color|shade|tone|size|variant|finish|scent|capacity|configuration|option/i.test(control.name + " " + control.group) && !/filter|sort/i.test(control.name) ||
      control.formMethod === "GET" && /variant|option|colou?r|finish|choice|size/i.test(control.fieldName || "")));
    const purchaseControl = controls.some(control => control.primary && /add to (?:cart|bag|basket)|buy now|sold out|unavailable/i.test(control.name));
    const productLinks = links.filter(link => link.area === "content" && /(?:₹|\$|€|£|\bINR\b|\bUSD\b)\s*[\d,]+|\b(?:sold out|in stock)\b/i.test(link.context));
    const primaryDecisionStructure = Boolean(primaryHeading && (purchaseControl || productControls && (specificationRows > 0 || selectedLabel || attributes.price || attributes["current price"])));
    const discoveryControls = controls.some(control => control.primary && (
      control.role === "combobox" && /sort|order|arrange|filter|refine|department|category|purpose|stock|availab/i.test(control.name) ||
      control.role === "checkbox" && /availab|stock|filter/i.test(control.name) ||
      control.role === "button" && /apply filters|filter results|refresh index|show results/i.test(control.name)));
    const path = location.pathname;
    let kind: PageObservation["kind"] = "other";
    if ((/return|refund|shipping|delivery|polic|terms/i.test(`${heading} ${path}`) || /return(?:s)? (?:accepted|within|window)|shipping (?:cost|charge|time)|refund(?:s)? within/i.test(text)) && !purchaseControl && !productControls) kind = "policy";
    else if (primaryDecisionStructure) kind = "product";
    else if (/search|results/i.test(`${heading} ${path}`) || new URL(location.href).searchParams.has("q")) kind = "search";
    else if (new Set(productLinks.map(link => link.url)).size >= 2 || discoveryControls && productLinks.length > 0 || /collection|catalog|catalogue|shop all|browse all/i.test(heading)) kind = "collection";
    else if ((productControls || Object.keys(attributes).length > 0) && /(?:₹|\$|€|£|\bINR\b|\bUSD\b)\s*[\d,]+/.test(text)) kind = "product";
    else if (path === "/" || /home|welcome/i.test(document.title) || links.some(link => /shop|browse|collection|catalog/i.test(link.text))) kind = "home";
    const descriptionElement = [...productRegion.querySelectorAll("[itemprop=description]")].find(element => visible(element) && inPrimaryRegion(element)) || [...productRegion.querySelectorAll("p")].find(paragraph =>
      visible(paragraph) && inPrimaryRegion(paragraph) && !paragraph.closest("nav,header,footer,aside"));
    const description = clean(descriptionElement?.textContent, 12000);
    const canonicalElement = document.querySelector<HTMLLinkElement>("link[rel=canonical]");
    const canonical = canonicalElement?.href && new URL(canonicalElement.href).origin === location.origin ? canonicalElement.href : location.href;
    const viewportIssues: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 3) viewportIssues.push("The page extends horizontally beyond the viewport.");
    const inaccessible = controls.filter(control => !control.disabled && !control.name);
    if (inaccessible.length) viewportIssues.push(`${inaccessible.length} visible controls lack an accessible name.`);
    const clipped = [...main.querySelectorAll("button,select,input,a[href]")].filter(visible).filter(element => { const rect = element.getBoundingClientRect(); return rect.left < -3 || rect.right > innerWidth + 3; });
    if (clipped.length) viewportIssues.push(`${clipped.length} controls extend beyond the viewport.`);
    const media = [...productRegion.querySelectorAll<HTMLImageElement>("img")].filter(image => visible(image) && inPrimaryRegion(image)).slice(0, 8).map(image => ({ url: image.currentSrc || image.src, alt: clean(image.alt, 180) }));
    return { url: location.href, canonical, heading, text, facts: facts || text, title: document.title, description, kind, links, controls, attributes, optionState, media, viewportIssues, currencyHint };
  });
}

export function displayedMoney(text: string, currencyHint?: string): { amountMinor: number; currency: string } | undefined {
  const match = text.match(/(₹|\bINR\b|\bRs\.?|US\$|\$|\bUSD\b|€|\bEUR\b|£|\bGBP\b)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  if (!match) return;
  const [whole, fraction = ""] = match[2].replace(/,/g, "").split(".");
  const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return;
  const currency = /₹|INR|Rs/i.test(match[1]) ? "INR" : /€|EUR/i.test(match[1]) ? "EUR" : /£|GBP/i.test(match[1]) ? "GBP" : /US\$|USD/.test(match[1]) ? "USD" : currencyHint;
  if (!currency) return;
  return { amountMinor, currency };
}

export function normalizedProductURL(raw: string, variantFields: string[] = []) {
  const url = new URL(raw); url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/^(?:variant|variant_id|color|colour|size|finish|option)$/i.test(key) || variantFields.includes(key)) url.searchParams.delete(key);
  return url.href;
}

export function productFromSnapshot(snapshot: SemanticSnapshot, pageId: string, evidenceIds: string[], currencyEvidenceIds: string[] = []): ProductObservation | null {
  if (snapshot.kind !== "product") return null;
  const variantFields = snapshot.controls.filter(control => control.fieldName && (control.role === "combobox" && /colou?r|shade|tone|size|variant|finish|scent|capacity|configuration|option|pack/i.test(control.name) ||
    control.role === "button" && /variant|option|colou?r|finish|choice|size/i.test(control.fieldName!))).map(control => control.fieldName!);
  const url = normalizedProductURL(snapshot.canonical, variantFields), id = stableId("product", url);
  const options = Object.fromEntries(Object.entries(snapshot.optionState).sort(([a], [b]) => a.localeCompare(b)));
  const variantId = stableId("variant", `${url}|${JSON.stringify(options)}`);
  const money = displayedMoney(snapshot.attributes.price || snapshot.attributes["current price"] || snapshot.facts, snapshot.currencyHint);
  const stockText = snapshot.attributes.availability || snapshot.attributes.stock || snapshot.facts.split("\n").find(line => /^(?:sold out|out of stock|currently unavailable|not available|available\b|in stock\b|ready to ship)/i.test(line)) || "";
  const availability = /sold out|out of stock|currently unavailable|not available|unavailable to purchase/i.test(stockText) ? "sold_out" :
    /\bin stock\b|\bavailable(?: to (?:buy|purchase|order))?\b|ready to ship|ships (?:today|tomorrow)|dispatch(?:es)? in/i.test(stockText) ? "available" : "unknown";
  const attributes: Record<string, string> = { ...snapshot.attributes, ...options, description: snapshot.description };
  if (stockText) attributes.availability ??= stockText;
  const materialKey = Object.keys(attributes).find(key => /^(?:material|fabric|composition|fibre|fiber|outer|made of)$/i.test(key));
  if (materialKey) attributes.material = attributes[materialKey];
  const closureField = Object.keys(snapshot.attributes).find(key => /^(?:closure(?: type)?|fastening(?: type)?|clasp)$/i.test(key));
  if (closureField) attributes.closure = snapshot.attributes[closureField];
  else {
    const explicitClosure = snapshot.description.match(/\b(adjustable|zip(?:per)?|fixed(?:[- ]size)?|snap(?:back)?|buckle|button|drawstring|magnetic|hook[ -]and[ -]loop|velcro)(?:\s+(?:metal|plastic|rear|back|sliding))?\s+(?:closure|fastening|clasp)\b/i);
    if (explicitClosure) attributes.closure = explicitClosure[0];
  }
  const adjustableFields = Object.entries(snapshot.attributes).filter(([key, value]) => /\badjustable\b/i.test(value) && /strap|handle|arm|head|height|width|length|adjust|closure|fasten/i.test(key));
  if (adjustableFields.length) attributes.adjustability ??= adjustableFields.map(([key, value]) => `${key}: ${value}`).join("; ");
  const colourKey = Object.keys(attributes).find(key => /colou?r|shade|tone|finish/i.test(key));
  if (colourKey) attributes.colour = attributes[colourKey];
  const measurements: MeasurementObservation[] = [];
  const measurementKind = (field: string) => /head.*(?:circumference|size|fit)|(?:circumference|size|fit).*head/i.test(field) ? "head_circumference" :
    field.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const addMeasurement = (field: string, value: string) => {
    const range = value.match(/(\d+(?:\.\d+)?)\s*[–—-]\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches|inch|in|ml|l|kg|g)\b/i);
    const scalar = range ? null : value.match(/^\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches|inch|in|ml|l|kg|g)\b/i);
    if (!range && !scalar) return;
    const min = Number(range?.[1] || scalar?.[1]), max = range ? Number(range[2]) : min;
    const rawUnit = range?.[3] || scalar?.[2] || "", unit = /^inch/i.test(rawUnit) ? "in" : rawUnit.toLowerCase();
    const kind = measurementKind(field);
    if (kind && min > 0 && max >= min && !measurements.some(existing => existing.kind === kind && existing.min === min && existing.max === max && existing.unit === unit)) measurements.push({ kind, min, max, unit, evidenceIds });
  };
  for (const [field, value] of Object.entries(snapshot.attributes)) if (/head|circumference|length|width|depth|height|diameter|dimension|capacity|weight|size|fit/i.test(field)) addMeasurement(field, value);
  for (const match of snapshot.facts.matchAll(/\b(head\s+(?:circumference|size|fit)|(?:strap|handle|arm)\s+length|width|depth|height|diameter|overall length)\s*:?\s*(\d+(?:\.\d+)?)\s*(?:[–—-]\s*\d+(?:\.\d+)?)?\s*(?:cm|mm|inches|inch|in)\b/gi)) addMeasurement(match[1], match[0].slice(match[1].length));
  const variant: VariantObservation = { id: variantId, label: Object.values(options).join(" / ") || "Default", options,
    price: money ? { ...money, evidenceIds: [...new Set([...evidenceIds, ...currencyEvidenceIds])] } : undefined, availability, attributes, measurements, evidenceIds };
  const category = attributes.category || attributes["product type"] || attributes.type;
  // Selected option facts stay on the variant; copying them to the design would leak them into another colourway.
  return { id, url, pageId, name: snapshot.heading, category, description: snapshot.description, attributes: {}, variants: [variant], evidenceIds,
    media: snapshot.media.map(media => ({ ...media, evidenceIds })) };
}
