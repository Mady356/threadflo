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
    const variationWords = /colou?r|shade|tone|size|variant|finish|scent|capacity|configuration|option|choice|pack|style|format|edition|flavou?r|pattern|length|width|\bfit\b|mount|shape/i;
    const optionLabel = (label: string) => clean(label.replace(/\s*[—–|]\s*(?:(?:₹|\$|€|£|INR|USD|EUR|GBP)\s*\d|sold out|available|in stock).*$/i, "").replace(/\s*\((?:sold out|in stock|available)\)\s*$/i, "").replace(/^(?:colou?r|size|fit|option|variant|finish|style|mount|shape)\s*:\s*/i, "").replace(/^([^:;]{1,100}):\s+.+$/, "$1"), 120);
    const optionPieces=(label:string)=>[optionLabel(label),...optionLabel(label).split(/\s*[/|]\s*|\s+[—–]\s+/)].filter(Boolean);
    const identityText = (value: string) => optionLabel(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const purchaseName = (value: string) => /add to (?:cart|bag|basket)|buy now|order now|sold out/i.test(value) || /^add\s+(?!.*\b(?:comment|review|note|wishlist|wish list|compare|comparison|filter|field|row)\b).+/i.test(value);
    const stockPhrase = (value: string) => /\b(?:some|other|most|certain|not all)\s+(?:products?|items?|units?|variants?|options?)\b/i.test(value)?undefined:value.match(/\b(?:no (?:products?|items?|units?|variants?|options?)(?: are)? (?:in stock|available)|sold out|out of stock|not in stock|no stock|currently unavailable|not available|unavailable to purchase|in stock|available to (?:buy|purchase|order)|ready to ship)\b/i)?.[0];
    const offerLine = (value: string) => {
      const text = clean(value, 1000);
      const match = text.match(/^(?:(?:(?:current|unit|sale|retail|our)\s+)?(?:price|cost)\s*:?\s*)?((?:₹|\bINR(?![A-Za-z])|\bRs\.?|US\$|\$|\bUSD(?![A-Za-z])|€|\bEUR(?![A-Za-z])|£|\bGBP(?![A-Za-z]))\s*[0-9](?:[0-9,.]*[0-9])?(?:\s*(?:USD|INR|EUR|GBP)\b)?)(?=$|[\s.,;—–-])/i);
      if (!match) return undefined;
      const remainder = text.slice(match[0].length);
      if (!/^(?:(?:current|unit|sale|retail|our)\s+)?(?:price|cost)\b/i.test(text) && remainder.replace(/[.,;—–-]/g, "").trim() && !stockPhrase(remainder)) return undefined;
      return { price: match[1].trim(), availability: stockPhrase(remainder) };
    };
    const componentHeading = /^(?:selected|current) (?:option|variant|choice)|^(?:price|availability|specifications?|product details?|description|all (?:option|variant)(?: details)?|options?|measurements?)$/i;
    const regionHeading = (region: Element) => {
      const headings = [...region.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")].filter(element => visible(element) && !element.closest("nav,footer,aside,[role=complementary]") &&
        !(element.closest("header") && !element.closest("article,[itemtype*=Product]")));
      return headings.find(element => element.matches('[itemprop~="name"]') && !element.querySelector("a[href]")) ||
        headings.find(element => !element.querySelector("a[href]") && !componentHeading.test(clean(element.textContent))) || headings[0] || null;
    };
    const offerStructure = (region: Element) => {
      const heading = regionHeading(region);
      const content = clean((region as HTMLElement).innerText);
      const labelledPrice = /(?:^|\n)(?:(?:current|unit|sale|retail|our)\s+)?(?:price|cost)\s*:?\s*(?:\n\s*)?(?:₹|\$|€|£|INR|USD|EUR|GBP)\s*\d/i.test(content) || content.split("\n").some(line => Boolean(offerLine(line))) ||
        [...region.querySelectorAll('[itemprop~="price"]')].some(visible);
      const controls = [...region.querySelectorAll("button,select,input,[role=button]")].filter(visible);
      const purchase = controls.some(element => purchaseName(name(element)));
      const variation = controls.some(element => variationWords.test(`${name(element)} ${element.getAttribute("name") || ""} ${element.closest("fieldset")?.querySelector("legend")?.textContent || ""}`));
      const rows = region.querySelectorAll("dt,tr").length;
      const headingLink = heading?.querySelector<HTMLAnchorElement>("a[href]");
      const listingHeading = headingLink && new URL(headingLink.href).href !== location.href;
      return { heading, qualifies: Boolean(heading && !listingHeading && !componentHeading.test(clean(heading.textContent)) && (labelledPrice && (purchase || variation || rows >= 2) || purchase && variation && rows >= 2)),
        structured: region.matches('[itemscope][itemtype*="Product"]') };
    };
    const regions = [...main.querySelectorAll('article,section,[itemscope][itemtype*="Product"]')].slice(0, 120).concat(main).filter(region => visible(region) && !region.closest("aside,[role=complementary],nav,footer"));
    const structures = new Map(regions.map(region => [region, offerStructure(region)]));
    const offers = regions.filter(region => structures.get(region)!.qualifies);
    const headingLevel = (heading: Element) => /^H[1-6]$/.test(heading.tagName) ? Number(heading.tagName.slice(1)) : Number(heading.getAttribute("aria-level") || 6);
    // A nested purchase panel is part of its enclosing product, not a new product whose name is its control heading.
    // Prefer the enclosing article/main identity when it precedes that panel; retain separate article/Product boundaries.
    const coherentOffers = offers.filter(region => !offers.some(parent => {
      if (parent === region || !parent.contains(region) || !(parent === main || parent.matches('article,main,[role=main],[itemscope][itemtype*="Product"]')) ||
          !region.matches("section") || structures.get(region)!.structured) return false;
      const outer = structures.get(parent)!.heading!, inner = structures.get(region)!.heading!;
      if (outer === inner) return parent.matches('article,[itemscope][itemtype*="Product"]');
      return !region.contains(outer) && Boolean(outer.compareDocumentPosition(inner) & Node.DOCUMENT_POSITION_FOLLOWING) && headingLevel(outer) <= headingLevel(inner);
    }));
    const explicitOffers = coherentOffers.filter(region => structures.get(region)!.structured && !coherentOffers.some(parent => parent !== region && parent.contains(region) && structures.get(parent)!.structured));
    const distinctOffers = explicitOffers.length ? explicitOffers : coherentOffers.filter(region => !coherentOffers.some(child => child !== region && region.contains(child)));
    const multipleOffers = distinctOffers.length > 1;
    const productRegion = distinctOffers.length === 1 ? distinctOffers[0] : main;
    const primaryHeading = regionHeading(productRegion);
    const relatedAside = (aside: Element) => /related products?|recommended|you may also|more products?|complete the look/i.test(clean(aside.getAttribute("aria-label") || aside.querySelector("h1,h2,h3,h4")?.textContent)) ||
      Boolean(aside.querySelector('article a[href], [itemtype*="Product"] a[href]'));
    const inPrimaryRegion = (element: Element) => {
      const article = element.closest("article");
      const aside = element.closest("aside,[role=complementary]");
      return productRegion.contains(element) && !element.closest("nav,footer") && (!aside || productRegion.contains(aside) && !relatedAside(aside)) &&
        (!article || article === productRegion || !productRegion.contains(article) || !article.querySelector("h1 a[href],h2 a[href],h3 a[href]"));
    };
    const variationElement = (element: Element) => variationWords.test(`${name(element)} ${element.getAttribute("name") || ""} ${element.closest("fieldset,[role=group],[role=radiogroup],[role=tablist]")?.getAttribute("aria-label") || ""} ${element.closest("fieldset")?.querySelector("legend")?.textContent || ""}`);
    const selectedValues = [...productRegion.querySelectorAll<HTMLSelectElement>("select")].filter(element => visible(element) && inPrimaryRegion(element) && variationElement(element))
      .flatMap(element => [...element.selectedOptions].map(option => clean(option.textContent))).concat(
        [...productRegion.querySelectorAll<HTMLInputElement>("input[type=radio]:checked")].filter(element => visible(element) && inPrimaryRegion(element) && variationElement(element)).map(element => name(element)),
        [...productRegion.querySelectorAll('[aria-pressed=true],[aria-selected=true]')].filter(element => visible(element) && inPrimaryRegion(element) && variationElement(element)).map(element => name(element)));
    const optionButtons=[...productRegion.querySelectorAll<HTMLButtonElement>('button,input[type=submit],[role=button]')].filter(element=>visible(element)&&inPrimaryRegion(element)&&variationElement(element)&&!purchaseName(name(element)));
    const buttonLabel=(element:Element)=>optionLabel(name(element).replace(/^(?:see|view|choose|select)\s+/i,""));
    for(const button of optionButtons)if(button.form?.method.toUpperCase()==="GET"&&button.name&&new URL(location.href).searchParams.get(button.name)===button.value)selectedValues.push(buttonLabel(button));
    const allOptionLabels = [...productRegion.querySelectorAll<HTMLSelectElement>("select")].filter(element => visible(element) && inPrimaryRegion(element) && variationElement(element))
      .flatMap(element => [...element.options].flatMap(option => optionPieces(clean(option.textContent)))).concat(
        [...productRegion.querySelectorAll<HTMLInputElement>('input[type=radio]')].filter(element => visible(element) && inPrimaryRegion(element) && variationElement(element)).flatMap(element => optionPieces(name(element))),optionButtons.flatMap(element=>optionPieces(buttonLabel(element))));
    for (const term of [...productRegion.querySelectorAll("dt")].filter(inPrimaryRegion)) if (/^(?:selected|current) (?:option|variant|choice|colour|color|size)$/i.test(clean(term.textContent))) {
      if (term.nextElementSibling?.tagName === "DD") selectedValues.push(clean(term.nextElementSibling.textContent));
    }
    for(const paragraph of [...productRegion.querySelectorAll('p,output')].filter(element=>visible(element)&&inPrimaryRegion(element))){const selected=clean(paragraph.textContent).match(/^(?:selected|current) (?:option|variant|choice|colour|color|size|fit)\s*:\s*(.{1,120})$/i);if(selected)selectedValues.push(selected[1]);}
    const rowApplicable = (row: Element) => {
      const table = row.closest("table"); if (!table || row.closest("thead")) return !row.closest("thead");
      const headers = [...((table.querySelector("thead tr") || table.querySelector("tr"))?.querySelectorAll("th,td") || [])].map(cell => clean(cell.textContent));
      const optionIndex = headers.findIndex(header => /^(?:options?|variants?|selected option|choice|colour|color|finish|size|style|capacity|(?:[a-z]+ )?fit|mount(?:ing)?|shape)$/i.test(header));
      const headerRow = table.querySelector("thead tr") || table.querySelector("tr");
      const semanticHeader = Boolean(headerRow?.closest("thead")) || Boolean(headerRow && [...headerRow.children].every(cell => cell.tagName === "TH"));
      if (optionIndex < 0 || headers.length < 2 || headers.length === 2 && !semanticHeader && !/^(?:options?|variants?|choice|selected option)$/i.test(headers[optionIndex])) return true;
      const cells = [...row.querySelectorAll(":scope > th,:scope > td")];
      const axis = identityText(headers[optionIndex]);
      const axes=[axis,...axis.split(" ").slice(-1)].filter(Boolean).sort((a,b)=>b.length-a.length);
      const withoutAxis = (value: string) => { const literal=identityText(value),prefix=axes.find(axis=>literal.startsWith(axis+" "));return prefix?literal.slice(prefix.length+1):literal; };
      const actual = withoutAxis(cells[optionIndex]?.textContent || "");
      if (!actual || !selectedValues.length) return false;
      const selected = selectedValues.flatMap(optionPieces).map(withoutAxis).filter(Boolean);
      const joined = withoutAxis(selectedValues.join(" / "));
      return selected.includes(actual) || joined === actual || actual.split(" ").sort().join(" ") === joined.split(" ").sort().join(" ");
    };
    const scopedProse = (element: Element) => {
      const row=element.closest("tr");if(row&&!rowApplicable(row))return "";
      const paragraph=element.closest("p,li,output") || element;
      const original=clean((paragraph as HTMLElement).innerText || paragraph.textContent,2000);
      const escaped=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
      const labels=[...new Set(allOptionLabels.filter(Boolean))].sort((a,b)=>b.length-a.length);
      const choices=labels.map(escaped).join("|");
      const parts=choices?original.split(new RegExp(`(?:\\s+(?:and|but|while|whereas)\\s+|[;.]\\s+)(?=(?:${choices})(?:\\s|[:—–.]|$))`,"i")):[original];
      const selected=selectedValues.flatMap(optionPieces).map(identityText);
      const kept=parts.filter(part=>{
        const value=part.replace(/^(?:option|variant|size|fit|mount(?:ing)?|shape|colour|color|finish|style)\s+/i, "");
        const named=labels.filter(label=>identityText(value)===identityText(label)||new RegExp(`^${escaped(label)}(?:\\s*(?::|[—–]|\\.)|\\s+(?=[₹$€£0-9]|(?:USD|INR|EUR|GBP|price|costs?|stock|in stock|sold out|is|are|has|have|weighs?|measures?|fits?|includes?)\\b))`,"i").test(value));
        return !named.length||named.some(label=>selected.includes(identityText(label)));
      });
      if(kept.length!==parts.length)return kept.join("; ");
      return clean((element as HTMLElement).innerText || element.textContent,2000);
    };
    const proseApplicable = (element: Element) => Boolean(scopedProse(element));
    const mainText = clean((main as HTMLElement).innerText);
    const currencyLines = clean(document.body.innerText).split("\n").filter(line => /\b(?:USD|US dollars?|U\.S\. dollars?|INR|Indian rupees?|EUR|euros?|GBP|British pounds?)\b/i.test(line) && /currenc|prices?|dollars?|rupees?|euros?|pounds?/i.test(line)).slice(0, 3);
    const currencies = new Set(currencyLines.flatMap(line => [
      /\b(?:USD|US dollars?|U\.S\. dollars?)\b/i.test(line) ? "USD" : "", /\b(?:INR|Indian rupees?)\b/i.test(line) ? "INR" : "",
      /\b(?:EUR|euros?)\b/i.test(line) ? "EUR" : "", /\b(?:GBP|British pounds?)\b/i.test(line) ? "GBP" : "",
    ].filter(Boolean)));
    const currencyHint = currencies.size === 1 ? [...currencies][0] : undefined;
    const text = clean([mainText, ...currencyLines.filter(line => !mainText.includes(line))].join("\n"));
    const facts = [...productRegion.querySelectorAll("p,li,output,dt,dd,td,th,span,strong,h1,h2,h3,summary")].filter(element => visible(element) && inPrimaryRegion(element) && proseApplicable(element) &&
      !element.closest("button,input,select,option,textarea,summary,[role=button],label,nav,del,s,strike") &&
      !element.querySelector("p,output,dt,dd,td,th,h1,h2,h3,button,input,select,textarea,summary,[role=button]"))
      .map(element => clean(scopedProse(element), 1000)).filter(Boolean).join("\n").slice(0, 18000);
    const heading = clean(primaryHeading?.textContent || document.title, 200);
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
          if (candidate.querySelectorAll("a[href]").length <= 3 && /(?:₹|\$|€|£|\bINR\b|\bUSD\b|\bEUR\b|\bGBP\b)\s*[\d,]+/.test(candidate.innerText)) { context = candidate.innerText; break; }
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
    for (const row of [...productRegion.querySelectorAll("tr")].filter(element => inPrimaryRegion(element) && rowApplicable(element))) {
      const cells = [...row.querySelectorAll("th,td")].filter(visible);
      if (cells.length === 2 && !(row.querySelector("a[href]") && /(?:₹|\$|€|£|\bINR\b|\bUSD\b|\bEUR\b|\bGBP\b)\s*[\d,]+/.test((row as HTMLElement).innerText))) {
        attributes[clean(cells[0].textContent, 80).toLowerCase()] ??= clean(cells[1].textContent, 400); specificationRows++;
      } else if (cells.length >= 3) {
        const table = row.closest("table")!;
        const headerRow=table.querySelector("thead tr")||table.querySelector("tr");
        const headers = [...(headerRow?.querySelectorAll("th,td") || [])].map(cell => clean(cell.textContent));
        cells.forEach((cell, index) => {
          const header = headers[index];
          if (header && !/measurements? and facts|specifications?|details?/i.test(header)) attributes[header.toLowerCase()] ??= clean(cell.textContent, 400);
          for (const pair of clean(cell.textContent, 1000).split(/;|\n/)) {
            const match = pair.trim().match(/^([A-Za-z][A-Za-z /&()-]{1,45}):\s*(.{1,400})$/);
            if (match) attributes[match[1].trim().toLowerCase()] ??= match[2].trim();
          }
        });
      }
    }
    for (const line of (facts || text).split(/\n|;/)) {
      const match = line.trim().match(/^([A-Za-z][A-Za-z /&()-]{1,45}):\s*(.{1,400})$/);
      if (match) attributes[clean(match[1], 80).toLowerCase()] ??= clean(match[2], 400);
    }
    for (const element of [...productRegion.querySelectorAll("p,li,output")].filter(element => visible(element) && inPrimaryRegion(element) && proseApplicable(element) && !element.closest("tr"))) {
      const selectedText=scopedProse(element);
      const match = clean(selectedText, 500).match(/^([A-Za-z][A-Za-z /&()-]{1,45}):\s*(.{1,400})$/);
      if (match) attributes[match[1].trim().toLowerCase()] ??= match[2].trim();
      const offer=offerLine(selectedText);
      if(offer){attributes.price??=offer.price;if(offer.availability)attributes.availability??=offer.availability;}
    }
    const visiblePrice = [...productRegion.querySelectorAll('[itemprop~="price"]')].find(element => visible(element) && inPrimaryRegion(element) && proseApplicable(element) && !element.closest("tr"));
    if (visiblePrice) attributes.price ??= clean(visiblePrice.textContent, 100);
    const priceKey = ["current price", "sale price", "price", "unit price", "retail price", "our price", "cost"].find(key => attributes[key]);
    if (priceKey) attributes.price = attributes[priceKey];
    const availabilityKey = ["availability", "stock", "stock status", "purchase availability"].find(key => attributes[key]);
    if (availabilityKey) attributes.availability ??= attributes[availabilityKey];
    if(attributes.status&&stockPhrase(attributes.status))attributes.availability??=stockPhrase(attributes.status)!;
    const optionState: Record<string, string> = {};
    for (const control of controls) if (control.primary && control.role === "combobox" && control.options) {
      const chosen = control.options.find(option => option.value === control.value);
      if (chosen && variationWords.test(`${control.name} ${control.fieldName || ""} ${control.group || ""}`)) optionState[(control.name || control.fieldName || "option").toLowerCase()] = optionLabel(chosen.label);
    }
    for (const radio of [...productRegion.querySelectorAll<HTMLInputElement>("input[type=radio]:checked")].filter(inPrimaryRegion)) {
      const group = radio.closest("fieldset,[role=radiogroup]");
      const label = name(radio); if (label && variationWords.test(`${radio.name} ${group?.getAttribute("aria-label") || group?.querySelector("legend")?.textContent || ""}`)) optionState[radio.name || "option"] = optionLabel(label);
    }
    const selectedLabel = attributes["selected option"] || attributes["selected variant"] || attributes["selected colour"] || attributes["selected color"];
    for (const control of controls) if (control.primary && control.role === "button" && !purchaseName(control.name) && control.fieldName && control.formMethod === "GET" && variationWords.test(`${control.fieldName} ${control.group || ""}`)) {
      const selectedValue = new URL(location.href).searchParams.get(control.fieldName);
      if (selectedValue === control.value || !selectedValue && selectedLabel) optionState[control.fieldName] = optionLabel(selectedLabel || control.name.replace(/^(?:see|view|choose|select)\s+/i, ""));
    }
    for (const control of controls) if (control.primary && control.pressed && variationWords.test(control.group || control.name)) optionState[(control.group || "option").toLowerCase()] = optionLabel(control.name);
    if (!Object.keys(optionState).length && selectedLabel) optionState.option = optionLabel(selectedLabel);
    const productControls = controls.some(control => control.primary && (variationWords.test(`${control.name} ${control.group || ""} ${control.fieldName || ""}`) && !/filter|sort/i.test(control.name)));
    const purchaseControl = controls.some(control => control.primary && (purchaseName(control.name)||/unavailable/i.test(control.name)));
    const productLinks = links.filter(link => link.area === "content" && /(?:₹|\$|€|£|\bINR\b|\bUSD\b|\bEUR\b|\bGBP\b)\s*[\d,]+|\b(?:sold out|in stock)\b/i.test(link.context));
    const primaryDecisionStructure = Boolean(primaryHeading && (purchaseControl || productControls && (specificationRows > 0 || selectedLabel || attributes.price || attributes["current price"])));
    // A price mentioned in prose, editorial instructions or a generic labelled note is not a product offer.
    // Static single-option pages still qualify when an explicit price is bound to a visible specification block.
    const staticDecisionStructure = Boolean(primaryHeading && (attributes.price || attributes["current price"]) &&
      (specificationRows >= 2 || attributes.availability || attributes.stock || selectedLabel));
    const discoveryControls = controls.some(control => control.primary && (
      control.role === "combobox" && /sort|order|arrange|filter|refine|department|category|purpose|stock|availab/i.test(control.name) ||
      control.role === "checkbox" && /availab|stock|filter/i.test(control.name) ||
      control.role === "button" && /apply filters|filter results|refresh index|show results/i.test(control.name)));
    const path = location.pathname;
    let kind: PageObservation["kind"] = "other";
    if ((/return|refund|shipping|delivery|polic|terms/i.test(`${heading} ${path}`) || /return(?:s)? (?:accepted|within|window)|shipping (?:cost|charge|time)|refund(?:s)? within/i.test(text)) && !purchaseControl && !productControls) kind = "policy";
    else if (multipleOffers) kind = "collection";
    else if (primaryDecisionStructure || staticDecisionStructure && productRegion !== main) kind = "product";
    else if (/search|results/i.test(`${heading} ${path}`) || new URL(location.href).searchParams.has("q")) kind = "search";
    else if (productLinks.length > 0 || discoveryControls || /collection|catalog|catalogue|shop all|browse all|all products|our products/i.test(heading)) kind = "collection";
    else if (staticDecisionStructure) kind = "product";
    else if (path === "/" || /home|welcome/i.test(document.title) || links.some(link => /shop|browse|collection|catalog/i.test(link.text))) kind = "home";
    const descriptionElement = [...productRegion.querySelectorAll("[itemprop=description]")].find(element => visible(element) && inPrimaryRegion(element) && proseApplicable(element)) || [...productRegion.querySelectorAll("p")].find(paragraph =>
      visible(paragraph) && inPrimaryRegion(paragraph) && proseApplicable(paragraph) && !paragraph.closest("nav,header,footer,aside") && !paragraph.querySelector("a[href]") &&
      !/^(?:category|(?:selected|current) (?:option|variant)|(?:(?:current|sale|unit|retail) )?price|availability|stock)\s*:/i.test(clean(paragraph.textContent)));
    const description = clean(descriptionElement?scopedProse(descriptionElement):"", 12000);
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
  const match = text.match(/(₹|\bINR(?![A-Za-z])|\bRs\.?|US\$|\$|\bUSD(?![A-Za-z])|€|\bEUR(?![A-Za-z])|£|\bGBP(?![A-Za-z]))\s*([0-9](?:[0-9,.]*[0-9])?)/i);
  if (!match) return;
  const suffix = text.slice((match.index || 0) + match[0].length);
  const suffixCurrency=suffix.match(/^\s*(USD|INR|EUR|GBP)\b/i);
  const remainder=suffixCurrency?suffix.slice(suffixCurrency[0].length):suffix;
  const prefix = text.slice(0, match.index || 0);
  if (/\b(?:from|starting\s+at|as\s+low\s+as)\s*:?\s*$/i.test(prefix) || /^\s*and\s+up\b/i.test(remainder)) return;
  if (/^\s+[0-9]|^[A-Za-z0-9]|^\s*[–—-]\s*[0-9]/.test(remainder)) return;
  const [integer, fraction = "", ...extra] = match[2].split(".");
  if (extra.length || fraction.length > 2 || !/^[0-9]*$/.test(fraction) ||
      !(/^[0-9]+$/.test(integer) || /^[1-9][0-9]{0,2}(?:,[0-9]{3})+$/.test(integer) || /^[1-9][0-9]?(?:,[0-9]{2})*,[0-9]{3}$/.test(integer))) return;
  const whole = integer.replace(/,/g, "");
  const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return;
  const explicitCurrency = /₹|INR|Rs/i.test(match[1]) ? "INR" : /€|EUR/i.test(match[1]) ? "EUR" : /£|GBP/i.test(match[1]) ? "GBP" : /US\$|USD/i.test(match[1]) ? "USD" : undefined;
  const suffixCode=suffixCurrency?.[1].toUpperCase();
  if(suffixCode&&(explicitCurrency&&suffixCode!==explicitCurrency||match[1]==="$"&&suffixCode!=="USD"))return;
  const currency=explicitCurrency||suffixCode||(match[1]==="$"&&currencyHint!=="USD"?undefined:currencyHint);
  if (!currency) return;
  return { amountMinor, currency };
}

export function normalizedProductURL(raw: string, variantFields: string[] = []) {
  const url = new URL(raw); url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/^(?:utm_\w+|gclid|fbclid)$/i.test(key) || variantFields.includes(key)) url.searchParams.delete(key);
  return url.href;
}

export function productFromSnapshot(snapshot: SemanticSnapshot, pageId: string, evidenceIds: string[], currencyEvidenceIds: string[] = []): ProductObservation | null {
  if (snapshot.kind !== "product") return null;
  const variationWords=/colou?r|shade|tone|size|variant|finish|scent|capacity|configuration|option|choice|pack|style|format|edition|flavou?r|pattern|length|width|\bfit\b|mount|shape/i;
  const variantFields = snapshot.controls.filter(control => control.fieldName && ["combobox","radio","button"].includes(control.role)&&variationWords.test(`${control.name} ${control.fieldName} ${control.group || ""}`)).map(control => control.fieldName!);
  const quantityFields = snapshot.controls.filter(control => control.fieldName && /^(?:quantity|qty)$/i.test(control.name || control.fieldName)).map(control => control.fieldName!);
  const identityFields = [...variantFields, ...quantityFields];
  const observedURL = normalizedProductURL(snapshot.url, identityFields);
  const declaredURL = normalizedProductURL(snapshot.canonical, identityFields);
  // A page-supplied canonical tag is not permission to borrow another product's merchant facts.
  const url = declaredURL === observedURL ? declaredURL : observedURL, id = stableId("product", url);
  const options = Object.fromEntries(Object.entries(snapshot.optionState).sort(([a], [b]) => a.localeCompare(b)));
  const variantId = stableId("variant", `${url}|${JSON.stringify(options)}`);
  const money = displayedMoney(snapshot.attributes.price || snapshot.attributes["current price"] || snapshot.facts, snapshot.currencyHint);
  const stockText = snapshot.attributes.availability || snapshot.attributes.stock || snapshot.facts.split("\n").find(line => /^(?:sold out|out of stock|not in stock|no stock|currently unavailable|not available|available\b|in stock\b|ready to ship)/i.test(line)) ||
    snapshot.facts.split("\n").find(line=>/^(?:(?:price|cost)\s*:?\s*)?(?:₹|\$|€|£|INR|USD|EUR|GBP)\s*\d/i.test(line)&&/\b(?:in stock|out of stock|sold out|not in stock|not available)\b/i.test(line))||"";
  const availability = /\b(?:some|other|most|certain|not all)\s+(?:products?|items?|units?|variants?|options?)\b/i.test(stockText)?"unknown":/sold out|out of stock|not in stock|no stock|no (?:products?|items?|units?|variants?|options?)(?: are)? (?:in stock|available)|currently unavailable|not available|unavailable to purchase/i.test(stockText) ? "sold_out" :
    /\bin stock\b|\bavailable(?: to (?:buy|purchase|order))?\b|ready to ship|ships (?:today|tomorrow)|dispatch(?:es)? in/i.test(stockText) ? "available" : "unknown";
  const attributes: Record<string, string> = { ...snapshot.attributes, ...options, description: snapshot.description, visible_facts:snapshot.facts.slice(0,18000) };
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
    const unitPattern="(?:cm|centimetres?|centimeters?|mm|millimetres?|millimeters?|nm|nanometres?|nanometers?|[µμu]m|micrometres?|micrometers?|inches|inch|in|ml|millilitres?|milliliters?|litres?|liters?|l|metres?|meters?|m|kg|g|hours?|hrs?|h|minutes?|mins?|min|seconds?|secs?|s|[kmg]?hz|[km]?w|v|a|mah|wh|kwh|°\\s*[cf]|celsius|fahrenheit|cells?|count|pieces?|pcs?|days?|months?|years?)";
    const text=value.replace(/−/g,"-");
    const range = text.match(new RegExp(`^\\s*(?:(?:adjustable\\s+(?:from\\s+)?|from\\s+|between\\s+))?(-?\\d+(?:\\.\\d+)?)\\s*(?:[–—-]|to|and)\\s*(-?\\d+(?:\\.\\d+)?)\\s*(${unitPattern})\\b`,"i"));
    const scalar = range ? null : text.match(new RegExp(`^\\s*(-?\\d+(?:\\.\\d+)?)\\s*(${unitPattern})\\b`,"i"));
    if (!range && !scalar) return;
    const min = Number(range?.[1] || scalar?.[1]), max = range ? Number(range[2]) : min;
    const rawUnit = (range?.[3] || scalar?.[2] || "").replace(/\s/g,""), unit = /^inch/i.test(rawUnit) ? "in" : /^centimet/i.test(rawUnit) ? "cm" : /^millimet/i.test(rawUnit) ? "mm" : /^nanomet/i.test(rawUnit)?"nm":/^(?:[µμu]m|micromet)/i.test(rawUnit)?"um":/^millilit/i.test(rawUnit) ? "ml" : /^lit/i.test(rawUnit) ? "l" : /^met/i.test(rawUnit) ? "m" : /^(?:hours?|hrs?|h)$/i.test(rawUnit)?"h":/^min/i.test(rawUnit)?"min":/^(?:seconds?|secs?|s)$/i.test(rawUnit)?"s":/^(?:°c|celsius)$/i.test(rawUnit)?"c":/^(?:°f|fahrenheit)$/i.test(rawUnit)?"f":/^cell/i.test(rawUnit)?"cells":/^(?:count|pieces?|pcs?)$/i.test(rawUnit)?"count":rawUnit.toLowerCase();
    const kind = measurementKind(field);
    const temperature=unit==="c"||unit==="f",zeroAllowed=/^(?:h|min|s|cells|count|days?|months?|years?)$/.test(unit);
    const validMinimum=temperature||(zeroAllowed?min>=0:min>0);
    if (kind && Number.isFinite(min)&&Number.isFinite(max)&&validMinimum && max >= min && !measurements.some(existing => existing.kind === kind && existing.min === min && existing.max === max && existing.unit === unit)) measurements.push({ kind, min, max, unit, evidenceIds });
  };
  for (const [field, value] of Object.entries(snapshot.attributes)) if (!/price|currency|availability|stock|reference|sku|product code|item code|selected option|^option$/i.test(field)) {
    const literalField=field.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    addMeasurement(field, value.replace(new RegExp(`^\\s*${literalField}\\s*:\\s*`,"i"),""));
  }
  for (const match of snapshot.facts.matchAll(/\b(head\s+(?:circumference|size|fit)|(?:strap|handle|arm)\s+length|width|depth|height|diameter|overall length)\s*:?\s*(\d+(?:\.\d+)?)\s*(?:[–—-]\s*\d+(?:\.\d+)?)?\s*(?:cm|mm|inches|inch|in)\b/gi)) addMeasurement(match[1], match[0].slice(match[1].length));
  const variant: VariantObservation = { id: variantId, label: Object.values(options).join(" / ") || "Default", options,
    price: money ? { ...money, evidenceIds: [...new Set([...evidenceIds, ...currencyEvidenceIds])] } : undefined, availability, attributes, measurements, evidenceIds };
  const category = attributes.category || attributes["product type"] || attributes.type;
  // Selected option facts stay on the variant; copying them to the design would leak them into another colourway.
  return { id, url, pageId, name: snapshot.heading, category, description: snapshot.description, attributes: {}, variants: [variant], evidenceIds,
    media: snapshot.media.map(media => ({ ...media, evidenceIds })) };
}
