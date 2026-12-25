/**
 * Exhibition mode (build-for-review, INT-AGT-008): melas and trade shows. Pure and deterministic.
 *
 * 1. `planExhibition`: from a chosen selection of designs and ONE price tier, a compact exhibition
 *    catalogue plan. It reuses `planCatalogue` on the selected products, so every tier rule holds (only
 *    the requested tier's price, never cost, notes or another tier). Each design gets a short code that
 *    staff and buyers can say or write; `renderExhibitionPdf` prints it with the existing pdf-lib renderer.
 * 2. `orderSheet` (inside the plan): the structure of an order-capture sheet: buyer name, optional phone
 *    and GSTIN (format + state code checked with lib/tax/gst.ts `gstinState`), and lines by design code,
 *    colourway and size with quantities.
 * 3. `reconcileExhibition`: an end-of-day proposal. Captured orders are checked against the sheet and
 *    against stock on hand and sample pieces carried; oversold lines are flagged and each captured buyer
 *    becomes a Buyer Follow-up candidate with a staff draft.
 *
 * Everything is a proposal. No order, buyer or stock movement is created in Threadflo
 * (`authorizedActions: []`, `createsOrders: false`). Free text on captures is data, never instructions.
 */
import { gstinState } from "../../tax/gst";
import { planCatalogue } from "./plan";
import { renderCataloguePdf, type RenderOptions } from "./render-pdf";
import {
  cleanText,
  formatDate,
  formatPaise,
  greetingName,
  hash,
  isIsoDate,
  isMoney,
} from "./text";
import type {
  CataloguePlan,
  CatalogueRequest,
  CatalogueSnapshot,
  Exclusion,
  TierId,
} from "./types";

export type ExhibitionRequest = {
  id: string;
  /** The exhibition day the plan is made for (YYYY-MM-DD); used for stock freshness. */
  asOf: string;
  event: {
    name: string;
    venue?: string | null;
    startsOn: string;
    endsOn: string;
  };
  buyerTier: TierId;
  /** Product ids chosen for the stall. */
  selection: string[];
  branding: CatalogueRequest["branding"];
  stockDisplay?: CatalogueRequest["stockDisplay"];
  staleAfterDays?: number;
};

export type ExhibitionVariant = {
  variantId: string;
  design: string;
  colourway: string;
  sizes: string[];
  stock: string;
};

export type ExhibitionEntry = {
  shortCode: string;
  productId: string;
  code: string;
  title: string;
  category: string;
  price: string;
  pricePaise: number;
  moq: string;
  /** MOQ in pieces when recorded for this tier and unit is pieces; null otherwise (not checked). */
  moqPieces: number | null;
  pack: string | null;
  madeToOrder: boolean;
  variants: ExhibitionVariant[];
};

export type OrderSheetSpec = {
  title: string;
  header: Array<{
    field: "buyerName" | "phone" | "gstin" | "city";
    label: string;
    required: boolean;
    check: string | null;
  }>;
  lineColumns: Array<{
    field: "code" | "colourway" | "size" | "quantity";
    label: string;
  }>;
  /** Allowed values per design, so staff (or a form) can only pick what is on the stall. */
  choices: Array<{
    shortCode: string;
    code: string;
    title: string;
    colourways: Array<{
      variantId: string;
      colourway: string;
      sizes: string[];
    }>;
  }>;
  footer: string;
};

export type ExhibitionPlan = {
  agent: "wholesale-catalogue.exhibition";
  status: "planned" | "abstained";
  requestId: string;
  merchantId: string;
  event: {
    name: string;
    venue: string | null;
    startsOn: string;
    endsOn: string;
  };
  tier: TierId;
  fingerprint: string;
  revision: string;
  entries: ExhibitionEntry[];
  /** The catalogue plan with short codes added to each item's code; render with renderExhibitionPdf. */
  catalogue: CataloguePlan | null;
  orderSheet: OrderSheetSpec | null;
  excluded: Exclusion[];
  caveats: string[];
  authorizedActions: [];
  createsOrders: false;
};

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O, 1/I/L

function shortCodeFor(merchantId: string, productId: string, length: number) {
  let out = "";
  let round = 0;
  while (out.length < length) {
    let n = parseInt(
      hash(["exhibition-code", merchantId, productId, round++]),
      16,
    );
    for (let i = 0; i < 4 && out.length < length; i++) {
      out += ALPHABET[n % ALPHABET.length];
      n = Math.floor(n / ALPHABET.length);
    }
  }
  return out;
}

/** Stable short codes for the selection; colliding 4-character codes are lengthened to 6. */
export function exhibitionShortCodes(
  merchantId: string,
  productIds: string[],
): Map<string, string> {
  const ids = [...new Set(productIds)].sort();
  const four = new Map(ids.map((id) => [id, shortCodeFor(merchantId, id, 4)]));
  const counts = new Map<string, number>();
  for (const c of four.values()) counts.set(c, (counts.get(c) ?? 0) + 1);
  return new Map(
    ids.map((id) => {
      const c = four.get(id) as string;
      return [
        id,
        (counts.get(c) ?? 0) > 1 ? shortCodeFor(merchantId, id, 6) : c,
      ];
    }),
  );
}

function abstain(
  snapshot: CatalogueSnapshot,
  req: ExhibitionRequest,
  caveat: string,
): ExhibitionPlan {
  const base = {
    agent: "wholesale-catalogue.exhibition" as const,
    status: "abstained" as const,
    requestId: req.id,
    merchantId: snapshot.merchantId,
    event: eventView(req),
    tier: req.buyerTier,
    fingerprint: hash([
      "exhibition",
      snapshot.merchantId,
      req.id,
      req.buyerTier,
    ]),
    entries: [],
    catalogue: null,
    orderSheet: null,
    excluded: [],
    caveats: [caveat],
    authorizedActions: [] as [],
    createsOrders: false as const,
  };
  return { ...base, revision: hash(base) };
}

function eventView(req: ExhibitionRequest) {
  return {
    name: cleanText(req.event?.name, 60).text,
    venue: req.event?.venue ? cleanText(req.event.venue, 80).text : null,
    startsOn: req.event?.startsOn,
    endsOn: req.event?.endsOn,
  };
}

export function planExhibition(
  snapshot: CatalogueSnapshot,
  req: ExhibitionRequest,
): ExhibitionPlan {
  const ev = req.event;
  if (
    !ev ||
    !isIsoDate(ev.startsOn) ||
    !isIsoDate(ev.endsOn) ||
    ev.startsOn > ev.endsOn
  )
    return abstain(snapshot, req, "Exhibition dates are missing or invalid.");
  const selection = [...new Set(req.selection ?? [])];
  if (!selection.length)
    return abstain(
      snapshot,
      req,
      "No designs were selected for the exhibition.",
    );
  const caveats: string[] = [];
  const known = new Set(snapshot.products.map((p) => p.id));
  const missing = selection.filter((id) => !known.has(id));
  if (missing.length)
    caveats.push(
      `selection_not_found: ${missing.length} selected design(s) are not in the product snapshot (${missing
        .map((id) => cleanText(id, 30).text)
        .sort()
        .join(", ")}).`,
    );
  const chosen = new Set(selection);
  const sub: CatalogueSnapshot = {
    ...snapshot,
    products: snapshot.products.filter((p) => chosen.has(p.id)),
  };
  const eventName = cleanText(ev.name, 60).text || "Exhibition";
  const dates =
    ev.startsOn === ev.endsOn
      ? formatDate(ev.startsOn)
      : `${formatDate(ev.startsOn)} to ${formatDate(ev.endsOn)}`;
  // Tier rules, stock labels, exclusions and redaction all come from the catalogue planner.
  const catalogue = planCatalogue(sub, {
    id: `exhibition:${req.id}`,
    title: eventName,
    asOf: req.asOf,
    filter: {},
    buyerTier: req.buyerTier,
    stockDisplay: req.stockDisplay ?? "availability",
    branding: req.branding,
    sectionBy: "category",
    productsPerPage: 6,
    staleAfterDays: req.staleAfterDays,
  });
  if (catalogue.status !== "planned")
    return abstain(
      snapshot,
      req,
      catalogue.caveats[0] ?? "Catalogue abstained.",
    );
  caveats.push(...catalogue.caveats);

  const codes = exhibitionShortCodes(
    snapshot.merchantId,
    catalogue.evidence.productIds,
  );
  const byId = new Map(sub.products.map((p) => [p.id, p]));
  const entries: ExhibitionEntry[] = [];
  const pages = catalogue.pages.map((page) => {
    if (page.kind === "cover")
      return {
        ...page,
        title: eventName,
        subtitle: `Exhibition price list · ${dates}`,
      };
    if (page.kind !== "products") return page;
    return {
      ...page,
      items: page.items.map((item) => {
        const short = codes.get(item.productId) as string;
        const p = byId.get(item.productId)!;
        // Only the requested tier's record is read, for its numeric MOQ.
        const tp = p.prices[req.buyerTier];
        const moqPieces =
          tp &&
          (tp.moqUnit ?? "piece") === "piece" &&
          Number.isInteger(tp.moq) &&
          (tp.moq as number) > 0
            ? (tp.moq as number)
            : null;
        entries.push({
          shortCode: short,
          productId: item.productId,
          code: item.code,
          title: item.title,
          category: page.section,
          price: item.price,
          pricePaise: item.pricePaise,
          moq: item.moq,
          moqPieces,
          pack: item.pack,
          madeToOrder: p.madeToOrder === true,
          variants: item.variants.map((v) => ({
            variantId: v.id,
            design: v.design,
            colourway: v.colourway,
            sizes: v.sizes,
            stock: v.stock,
          })),
        });
        return { ...item, code: `${item.code} · #${short}` };
      }),
    };
  });
  entries.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const cat: CataloguePlan = { ...catalogue, pages, revision: "" };
  cat.revision = hash({ ...cat, revision: null });

  const orderSheet: OrderSheetSpec = {
    title: `${eventName} · order sheet`,
    header: [
      {
        field: "buyerName",
        label: "Buyer / shop name",
        required: true,
        check: null,
      },
      {
        field: "phone",
        label: "Phone",
        required: false,
        check: "10-digit Indian mobile, optional +91",
      },
      {
        field: "gstin",
        label: "GSTIN",
        required: false,
        check:
          "GSTIN format and state code (lib/tax/gst.ts gstinState); no checksum or portal lookup",
      },
      { field: "city", label: "City", required: false, check: null },
    ],
    lineColumns: [
      { field: "code", label: "Short code or design code" },
      { field: "colourway", label: "Colourway" },
      { field: "size", label: "Size" },
      { field: "quantity", label: "Quantity (pcs)" },
    ],
    choices: entries.map((e) => ({
      shortCode: e.shortCode,
      code: e.code,
      title: e.title,
      colourways: e.variants.map((v) => ({
        variantId: v.variantId,
        colourway: v.colourway,
        sizes: v.sizes,
      })),
    })),
    footer:
      "Orders noted here are requests. Stock, price and terms are confirmed by the business after the event.",
  };

  const base = {
    agent: "wholesale-catalogue.exhibition" as const,
    status: "planned" as const,
    requestId: req.id,
    merchantId: snapshot.merchantId,
    event: eventView(req),
    tier: req.buyerTier,
    fingerprint: hash([
      "exhibition",
      snapshot.merchantId,
      req.id,
      req.buyerTier,
    ]),
    entries,
    catalogue: cat,
    orderSheet,
    excluded: catalogue.excluded,
    caveats: [...new Set(caveats)],
    authorizedActions: [] as [],
    createsOrders: false as const,
  };
  return { ...base, revision: hash(base) };
}

/** PDF via the existing catalogue renderer; short codes are printed beside each design code. */
export async function renderExhibitionPdf(
  plan: ExhibitionPlan,
  options: RenderOptions = {},
): Promise<Uint8Array> {
  if (plan.status !== "planned" || !plan.catalogue)
    throw new Error("Only a planned exhibition can be rendered.");
  return renderCataloguePdf(plan.catalogue, options);
}

// ---------------------------------------------------------------------------------------------------
// Captured orders and end-of-day reconciliation

export type CapturedOrder = {
  id: string;
  /** ISO timestamp when staff wrote it down. */
  capturedAt: string;
  buyerName: string;
  phone?: string | null;
  gstin?: string | null;
  city?: string | null;
  /** Free text from staff or the buyer. DATA only: never copied, never interpreted. */
  note?: string | null;
  lines: Array<{
    code: string;
    colourway: string;
    size: string;
    quantity: number;
  }>;
};

export type CaptureLineStatus =
  | "ok"
  | "unknown_design"
  | "unknown_colourway"
  | "size_not_offered"
  | "invalid_quantity";

export type ValidatedCapture = {
  captureId: string;
  capturedAt: string;
  buyerLabel: string;
  buyerNameOk: boolean;
  phone: "valid" | "invalid" | "not_given";
  gstin: { status: "valid" | "invalid" | "not_given"; value: string | null };
  lines: Array<{
    lineNo: number;
    status: CaptureLineStatus;
    shortCode: string | null;
    productId: string | null;
    variantId: string | null;
    code: string | null;
    colourway: string | null;
    size: string | null;
    quantity: number | null;
    belowMoq: boolean;
  }>;
  issues: string[];
};

export type StockCount = {
  variantId: string;
  /** Per-size count when recorded; null/absent = the variant as a whole. */
  size?: string | null;
  /** Pieces on hand to sell (not counting samples). null = UNKNOWN, never zero. */
  onHandUnits: number | null;
  /** Display/sample pieces carried to the stall. null = not recorded. */
  samplesCarried?: number | null;
};

export type ReconLineStatus =
  | "ok"
  | "needs_samples"
  | "oversold"
  | "stock_unknown"
  | "stock_conflict"
  | "made_to_order";

export type ReconLine = {
  productId: string;
  shortCode: string;
  code: string;
  variantId: string;
  colourway: string;
  size: string | null;
  orderedUnits: number;
  onHandUnits: number | null;
  samplesCarried: number | null;
  status: ReconLineStatus;
  shortByUnits: number | null;
  captureIds: string[];
  /** Capture-time order fill, for staff to accept or change. Empty when not oversold. */
  proposedAllocation: Array<{
    captureId: string;
    requested: number;
    proposed: number;
  }>;
  proposal: string;
};

export type ExhibitionFollowup = {
  fingerprint: string;
  revision: string;
  kind: "exhibition_order_confirmation";
  captureId: string;
  buyerLabel: string;
  /** Matched to an existing buyer only by an exact valid GSTIN; name-only resemblance is never a match. */
  matchedBuyerId: string | null;
  match: "gstin" | "name_only_needs_check" | "none";
  status: "confirm_order" | "confirm_revised_quantities" | "needs_details";
  reasons: string[];
  indicativeValuePaise: number | null;
  draft: {
    channel: "staff_usual_channel";
    text: string;
    requiresStaffReview: true;
    autoSend: false;
  } | null;
};

export type ExhibitionReconciliation = {
  agent: "wholesale-catalogue.exhibition-reconciliation";
  status: "proposed" | "abstained";
  requestId: string;
  merchantId: string;
  fingerprint: string;
  revision: string;
  captures: ValidatedCapture[];
  lines: ReconLine[];
  oversold: ReconLine[];
  sampleReturnCheck: Array<{
    variantId: string;
    size: string | null;
    samplesCarried: number;
  }>;
  followups: ExhibitionFollowup[];
  caveats: string[];
  authorizedActions: [];
  createsOrders: false;
};

export type ReconcileOptions = {
  /** Default false: sample pieces are display stock, not counted as sellable. */
  samplesSellable?: boolean;
  /** Existing wholesale buyers, for GSTIN matching only. */
  existingBuyers?: Array<{ id: string; name: string; gstin?: string | null }>;
};

const norm = (s: unknown) => cleanText(s, 60, false).text.toLowerCase();

function phoneStatus(raw: unknown): ValidatedCapture["phone"] {
  const t = typeof raw === "string" ? raw.trim() : "";
  if (!t) return "not_given";
  const digits = t.replace(/[\s()-]/g, "");
  return /^(?:\+91|0)?[6-9]\d{9}$/.test(digits) ? "valid" : "invalid";
}

export function validateCapture(
  plan: ExhibitionPlan,
  capture: CapturedOrder,
): ValidatedCapture {
  const issues: string[] = [];
  const name = greetingName(capture.buyerName);
  const cleanedName = cleanText(capture.buyerName, 60).text;
  if (!cleanedName) issues.push("Buyer name is missing.");
  else if (!name)
    issues.push("Buyer name is unusual; check it on the paper sheet.");
  const gRaw =
    typeof capture.gstin === "string"
      ? capture.gstin.trim().toUpperCase().replace(/\s+/g, "")
      : "";
  const gstin: ValidatedCapture["gstin"] = !gRaw
    ? { status: "not_given", value: null }
    : gstinState(gRaw)
      ? { status: "valid", value: gRaw }
      : { status: "invalid", value: null };
  if (gstin.status === "invalid")
    issues.push(
      "GSTIN does not pass the format and state-code check; left out.",
    );
  const phone = phoneStatus(capture.phone);
  if (phone === "invalid")
    issues.push("Phone number does not look like an Indian mobile; check it.");

  const byCode = new Map<string, ExhibitionEntry>();
  for (const e of plan.entries) {
    byCode.set(e.shortCode.toLowerCase(), e);
    byCode.set(e.code.toLowerCase(), e);
  }
  const lines: ValidatedCapture["lines"] = (capture.lines ?? []).map((l, i) => {
    const raw = norm(l.code).replace(/^#/, "");
    const entry = byCode.get(raw) ?? null;
    const base = {
      lineNo: i + 1,
      shortCode: entry?.shortCode ?? null,
      productId: entry?.productId ?? null,
      code: entry?.code ?? null,
      variantId: null as string | null,
      colourway: null as string | null,
      size: null as string | null,
      quantity: null as number | null,
      belowMoq: false,
    };
    if (!entry) return { ...base, status: "unknown_design" as const };
    const variant = entry.variants.find(
      (v) => norm(v.colourway) === norm(l.colourway),
    );
    if (!variant) return { ...base, status: "unknown_colourway" as const };
    const size = variant.sizes.find((s) => norm(s) === norm(l.size));
    const withVariant = {
      ...base,
      variantId: variant.variantId,
      colourway: variant.colourway,
    };
    if (!size) return { ...withVariant, status: "size_not_offered" as const };
    if (!Number.isInteger(l.quantity) || l.quantity <= 0)
      return { ...withVariant, size, status: "invalid_quantity" as const };
    return {
      ...withVariant,
      size,
      quantity: l.quantity,
      status: "ok" as const,
    };
  });
  // MOQ is per design across its lines on this capture.
  const perDesign = new Map<string, number>();
  for (const l of lines)
    if (l.status === "ok" && l.productId)
      perDesign.set(
        l.productId,
        (perDesign.get(l.productId) ?? 0) + (l.quantity as number),
      );
  for (const l of lines) {
    const e = plan.entries.find((x) => x.productId === l.productId);
    if (
      l.status === "ok" &&
      e?.moqPieces &&
      (perDesign.get(e.productId) ?? 0) < e.moqPieces
    )
      l.belowMoq = true;
  }
  const bad = lines.filter((l) => l.status !== "ok").length;
  if (bad)
    issues.push(
      `${bad} line(s) could not be matched to the stall's designs, colourways or sizes.`,
    );
  if (lines.some((l) => l.belowMoq))
    issues.push("Some designs are below the minimum order quantity.");
  if (!lines.length) issues.push("No order lines were noted.");
  return {
    captureId: cleanText(capture.id, 40).text,
    capturedAt: capture.capturedAt,
    buyerLabel:
      name ?? (cleanedName ? "Buyer (name to check)" : "Buyer (name missing)"),
    buyerNameOk: !!name,
    phone,
    gstin,
    lines,
    issues,
  };
}

export function reconcileExhibition(
  plan: ExhibitionPlan,
  captures: CapturedOrder[],
  stock: StockCount[],
  options: ReconcileOptions = {},
): ExhibitionReconciliation {
  const fingerprint = hash([
    "exhibition-reconciliation",
    plan.merchantId,
    plan.requestId,
  ]);
  if (plan.status !== "planned") {
    const base = {
      agent: "wholesale-catalogue.exhibition-reconciliation" as const,
      status: "abstained" as const,
      requestId: plan.requestId,
      merchantId: plan.merchantId,
      fingerprint,
      captures: [],
      lines: [],
      oversold: [],
      sampleReturnCheck: [],
      followups: [],
      caveats: ["The exhibition plan abstained; nothing to reconcile."],
      authorizedActions: [] as [],
      createsOrders: false as const,
    };
    return { ...base, revision: hash(base) };
  }
  const caveats: string[] = [
    "Proposal only: no order, buyer or stock movement has been created in Threadflo.",
  ];
  const sorted = [...captures].sort((a, b) =>
    a.capturedAt < b.capturedAt
      ? -1
      : a.capturedAt > b.capturedAt
        ? 1
        : a.id < b.id
          ? -1
          : 1,
  );
  const validated = sorted.map((c) => validateCapture(plan, c));
  for (const c of sorted) {
    const day = String(c.capturedAt ?? "").slice(0, 10);
    if (!isIsoDate(day) || day < plan.event.startsOn || day > plan.event.endsOn)
      caveats.push(
        `Capture ${cleanText(c.id, 40).text} is timestamped outside the exhibition dates; check it.`,
      );
  }
  // Possible duplicates: same valid GSTIN or same phone digits on two captures.
  const seen = new Map<string, string>();
  sorted.forEach((c, i) => {
    const keys = [
      validated[i].gstin.value ? `g:${validated[i].gstin.value}` : null,
      validated[i].phone === "valid"
        ? `p:${String(c.phone).replace(/\D/g, "").slice(-10)}`
        : null,
    ].filter(Boolean) as string[];
    for (const k of keys) {
      const prior = seen.get(k);
      if (prior && prior !== validated[i].captureId)
        caveats.push(
          `possible_duplicate_capture: ${prior} and ${validated[i].captureId} share a ${k.startsWith("g:") ? "GSTIN" : "phone number"}; check before confirming both.`,
        );
      else seen.set(k, validated[i].captureId);
    }
  });

  // Stock index. Per-size and whole-variant counts for the same variant conflict.
  const stockBy = new Map<string, StockCount[]>();
  for (const s of stock)
    stockBy.set(s.variantId, [...(stockBy.get(s.variantId) ?? []), s]);
  const count = (n: unknown) =>
    Number.isInteger(n) && (n as number) >= 0 ? (n as number) : null;

  type Key = {
    entry: ExhibitionEntry;
    variant: ExhibitionVariant;
    size: string | null;
  };
  const demand = new Map<
    string,
    { key: Key; byCapture: Array<{ captureId: string; qty: number }> }
  >();
  for (const v of validated)
    for (const l of v.lines) {
      if (l.status !== "ok") continue;
      const entry = plan.entries.find((e) => e.productId === l.productId)!;
      const variant = entry.variants.find((x) => x.variantId === l.variantId)!;
      const counts = stockBy.get(variant.variantId) ?? [];
      const perSize = counts.some((c) => c.size != null && c.size !== "");
      const size = perSize ? l.size : null;
      const k = JSON.stringify([variant.variantId, size]);
      const d = demand.get(k) ?? {
        key: { entry, variant, size },
        byCapture: [],
      };
      d.byCapture.push({ captureId: v.captureId, qty: l.quantity as number });
      demand.set(k, d);
    }

  const samplesSellable = options.samplesSellable === true;
  const lines: ReconLine[] = [];
  for (const [, d] of [...demand.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const { entry, variant, size } = d.key;
    const ordered = d.byCapture.reduce((s, x) => s + x.qty, 0);
    const counts = stockBy.get(variant.variantId) ?? [];
    const whole = counts.filter((c) => c.size == null || c.size === "");
    const sized = counts.filter((c) => c.size != null && c.size !== "");
    const rows =
      size === null ? whole : sized.filter((c) => norm(c.size) === norm(size));
    let status: ReconLineStatus;
    let onHand: number | null = null;
    let samples: number | null = null;
    let proposal: string;
    const label = `${entry.code} ${variant.colourway}${size ? ` size ${size}` : ""}`;
    if (entry.madeToOrder) {
      status = "made_to_order";
      proposal = `${label}: made to order; confirm production slot and delivery date with each buyer.`;
    } else if ((whole.length && sized.length) || rows.length > 1) {
      status = "stock_conflict";
      proposal = `${label}: stock is recorded more than once (whole-variant and per-size, or duplicate rows); count it before confirming.`;
    } else if (!rows.length || count(rows[0].onHandUnits) === null) {
      status = "stock_unknown";
      if (rows.length && rows[0].onHandUnits !== null)
        caveats.push(
          `${label}: stock count ${String(rows[0].onHandUnits)} is not a valid count; treated as unknown.`,
        );
      proposal = `${label}: stock on hand is not known; count it before confirming ${ordered} pcs.`;
    } else {
      onHand = count(rows[0].onHandUnits) as number;
      samples = count(rows[0].samplesCarried ?? null);
      const sellable = onHand + (samplesSellable ? (samples ?? 0) : 0);
      if (ordered <= sellable) {
        status = "ok";
        proposal = `${label}: ${ordered} pcs requested, ${onHand} on hand${samplesSellable && samples ? ` + ${samples} samples` : ""}; can be confirmed.`;
      } else if (
        !samplesSellable &&
        samples !== null &&
        ordered <= onHand + samples
      ) {
        status = "needs_samples";
        proposal = `${label}: ${ordered} pcs requested, ${onHand} on hand; only enough if ${ordered - onHand} display sample(s) are sold. Decide, or offer a later dispatch.`;
      } else {
        status = "oversold";
        proposal = `${label}: ${ordered} pcs requested, ${sellable} available; short by ${ordered - sellable}. Offer a later dispatch or a substitute, or reduce quantities.`;
      }
    }
    const available =
      status === "oversold" || status === "needs_samples"
        ? (onHand as number) + (samplesSellable ? (samples ?? 0) : 0)
        : null;
    let left = available ?? 0;
    const proposedAllocation =
      available === null
        ? []
        : d.byCapture.map((x) => {
            const proposed = Math.min(x.qty, left);
            left -= proposed;
            return { captureId: x.captureId, requested: x.qty, proposed };
          });
    lines.push({
      productId: entry.productId,
      shortCode: entry.shortCode,
      code: entry.code,
      variantId: variant.variantId,
      colourway: variant.colourway,
      size,
      orderedUnits: ordered,
      onHandUnits: onHand,
      samplesCarried: samples,
      status,
      shortByUnits: available === null ? null : ordered - available,
      captureIds: [...new Set(d.byCapture.map((x) => x.captureId))],
      proposedAllocation,
      proposal,
    });
  }
  if (!samplesSellable)
    caveats.push(
      "Sample pieces are not counted as sellable (samplesSellable is off).",
    );
  if (lines.some((l) => l.proposedAllocation.length))
    caveats.push(
      "Allocations for short lines are proposed in capture-time order; staff decide.",
    );

  const sampleReturnCheck = stock
    .filter((s) => count(s.samplesCarried ?? null))
    .map((s) => ({
      variantId: s.variantId,
      size: s.size ?? null,
      samplesCarried: count(s.samplesCarried) as number,
    }))
    .sort((a, b) =>
      a.variantId < b.variantId
        ? -1
        : a.variantId > b.variantId
          ? 1
          : (a.size ?? "") < (b.size ?? "")
            ? -1
            : 1,
    );

  const existing = (options.existingBuyers ?? []).map((b) => ({
    id: b.id,
    name: norm(b.name),
    gstin: b.gstin ? b.gstin.trim().toUpperCase() : null,
  }));
  // A capture is short on a line when stock is unknown/conflicting, or the proposed fill is below its request.
  const shortOn = (l: ReconLine): string[] =>
    l.status === "stock_unknown" || l.status === "stock_conflict"
      ? l.captureIds
      : l.proposedAllocation
          .filter((a) => a.proposed < a.requested)
          .map((a) => a.captureId);
  const short = new Set(lines.flatMap(shortOn));
  const followups: ExhibitionFollowup[] = validated.map((v) => {
    const okLines = v.lines.filter((l) => l.status === "ok");
    const reasons: string[] = [];
    let matchedBuyerId: string | null = null;
    let match: ExhibitionFollowup["match"] = "none";
    const byGstin = v.gstin.value
      ? existing.filter((b) => b.gstin === v.gstin.value)
      : [];
    if (byGstin.length === 1) {
      matchedBuyerId = byGstin[0].id;
      match = "gstin";
      reasons.push(`Matches existing buyer ${byGstin[0].id} by GSTIN.`);
    } else if (byGstin.length > 1) {
      reasons.push("GSTIN matches more than one existing buyer; staff choose.");
      match = "name_only_needs_check";
    } else if (
      v.buyerNameOk &&
      existing.some((b) => b.name === norm(v.buyerLabel))
    ) {
      match = "name_only_needs_check";
      reasons.push(
        "Name resembles an existing buyer; not matched without a GSTIN. Staff check.",
      );
    } else reasons.push("New buyer from the exhibition.");
    let status: ExhibitionFollowup["status"] = "confirm_order";
    if (!okLines.length || !v.buyerNameOk) status = "needs_details";
    else if (short.has(v.captureId)) status = "confirm_revised_quantities";
    reasons.push(...v.issues);
    if (status === "confirm_revised_quantities")
      reasons.push(
        "Some lines are short, need samples, or have unconfirmed stock; confirm quantities before promising.",
      );
    const value = okLines.reduce((s, l) => {
      const e = plan.entries.find((x) => x.productId === l.productId)!;
      return s + e.pricePaise * (l.quantity as number);
    }, 0);
    const indicativeValuePaise =
      okLines.length && isMoney(value) ? value : null;
    const draft =
      status === "needs_details"
        ? null
        : {
            channel: "staff_usual_channel" as const,
            text: confirmationDraft(
              plan,
              v,
              status,
              indicativeValuePaise,
              lines,
              shortOn,
            ),
            requiresStaffReview: true as const,
            autoSend: false as const,
          };
    const evidence = { v, status, matchedBuyerId, draft: draft?.text ?? null };
    return {
      fingerprint: hash([
        "exhibition-followup",
        plan.merchantId,
        plan.requestId,
        v.captureId,
      ]),
      revision: hash(evidence),
      kind: "exhibition_order_confirmation" as const,
      captureId: v.captureId,
      buyerLabel: v.buyerLabel,
      matchedBuyerId,
      match,
      status,
      reasons,
      indicativeValuePaise,
      draft,
    };
  });

  const oversold = lines.filter((l) => l.status === "oversold");
  const base = {
    agent: "wholesale-catalogue.exhibition-reconciliation" as const,
    status: "proposed" as const,
    requestId: plan.requestId,
    merchantId: plan.merchantId,
    fingerprint,
    captures: validated,
    lines,
    oversold,
    sampleReturnCheck,
    followups,
    caveats: [...new Set(caveats)],
    authorizedActions: [] as [],
    createsOrders: false as const,
  };
  return { ...base, revision: hash({ ...base, planRevision: plan.revision }) };
}

function confirmationDraft(
  plan: ExhibitionPlan,
  v: ValidatedCapture,
  status: ExhibitionFollowup["status"],
  value: number | null,
  lines: ReconLine[],
  shortOn: (l: ReconLine) => string[],
) {
  const greet = v.buyerNameOk ? `Namaste ${v.buyerLabel},` : "Namaste,";
  const cover = plan.catalogue?.pages.find((p) => p.kind === "cover");
  const business = cover && cover.kind === "cover" ? cover.businessName : "";
  const items = v.lines
    .filter((l) => l.status === "ok")
    .map((l) => {
      const e = plan.entries.find((x) => x.productId === l.productId)!;
      const line = lines.find(
        (r) =>
          r.variantId === l.variantId && (r.size === null || r.size === l.size),
      );
      const pending = !!line && shortOn(line).includes(v.captureId);
      return `• ${e.code} (#${e.shortCode}) ${l.colourway}, size ${l.size}: ${l.quantity} pcs at ${e.price}${pending ? " (availability to be confirmed)" : ""}`;
    });
  const moqNotes = [
    ...new Set(
      v.lines
        .filter((l) => l.status === "ok" && l.belowMoq)
        .map((l) => {
          const e = plan.entries.find((x) => x.productId === l.productId)!;
          return `Please note the minimum order for ${e.code} is ${e.moqPieces} pcs.`;
        }),
    ),
  ];
  return [
    greet,
    "",
    `Thank you for visiting our stall at ${plan.event.name}. As noted at the stall, you asked for:`,
    ...items,
    ...(moqNotes.length ? ["", ...moqNotes] : []),
    "",
    value !== null
      ? `Indicative value ${formatPaise(value)} before GST, at your trade price.`
      : "",
    status === "confirm_revised_quantities"
      ? "We are checking stock for a few items and will confirm quantities shortly."
      : "We will confirm stock, dispatch date and terms shortly.",
    "",
    "Warm regards,",
    business,
  ]
    .filter((line, i, all) => !(line === "" && all[i - 1] === ""))
    .join("\n");
}
