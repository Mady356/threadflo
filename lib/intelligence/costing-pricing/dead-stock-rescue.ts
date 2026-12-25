/**
 * Dead-stock rescue (build-for-review only, INT-AGT-008).
 *
 * Pure and deterministic: no I/O, no model calls, no writes. For each slow or
 * unsold variant that Product & Stock reported, proposes a ranked set of rescue
 * options with reasons: hold for a fitting festival, bundle with a fast mover,
 * markdown, wholesale lot, re-dye/rework, return to supplier, move to another
 * channel or branch.
 *
 * - Floors come from Costing & Pricing (`analyzeCosting` output); no option
 *   prices a piece below the explicit cost per piece.
 * - `finance.profit` is disabled: options show cash recovered next to the
 *   explicit cost of the same units, never a difference or a rate of return.
 * - Unknown cost, unverified stock or incomplete sales coverage abstain.
 *   Unknown is never treated as zero.
 * - One variant is one subject. Variants are never pooled (INT-CORE-002).
 * - Observed paces at other locations are not forecasts (`forecast.demand` is
 *   disabled).
 */
import { createHash } from "node:crypto";
import { REVIEW_POLICY } from "../product-stock/profile";
import {
  channelFloor,
  feeFor,
  roundDownToPricePoint,
  roundUpToPricePoint,
  type Channel,
  type DesignResult,
  type Source,
} from "./engine";

export const DEAD_STOCK_VERSION = "dead-stock-rescue-v1";

/** Agent's choices, not calibrated on real data. */
export const DEAD_STOCK_DEFAULTS = {
  festivalWindowDays: 60,
  staleAfterDays: 7,
  minLotUnits: 3,
  bundleSlowDiscountPercent: 15,
} as const;

/** Slow-mover evidence in the shape Product & Stock reports (profile metrics + `slow_moving` case). */
export type SlowMoverEvidence = {
  caseId?: string | null;
  asOf: string;
  window: { from: string; to: string };
  /** metrics.available.value */
  available: number | null;
  /** metrics.oldestAvailable.value */
  oldestAvailableDays: number | null;
  /** metrics.gross.value (units sold in the window) */
  sold: number | null;
  lastSaleAt: string | null;
  /** metrics.sellThrough.value: Product & Stock leaves this null until opening stock is verified. */
  sellThroughPercent: number | null;
  salesCoverage: "complete_recorded_window" | "partial" | "missing";
  stockKnown: boolean;
  authority: "threadflo" | "shopify";
  conflicts?: string[];
  source: Source;
};

export type OtherLocation = {
  location: string;
  kind: "branch" | "channel";
  /** Channel id in policy.channels when the destination sells through one. */
  channel?: string | null;
  sold: number | null;
  available: number | null;
  salesCoverage: "complete_recorded_window" | "partial" | "missing";
  window: { from: string; to: string };
  transferCostMinorPerPiece?: number | null;
  source: Source;
};

export type SlowItem = {
  /** The exact verified Threadflo variant (Product & Stock `subject`). */
  subject: string;
  designId: string;
  category: string;
  colour: string | null;
  occasions: string[];
  location: string;
  /** Channel the stock currently sells through (policy.channels id). */
  channel: string | null;
  productStock: SlowMoverEvidence;
  /** Shopify ↔ Threadflo variant mapping; required when stock authority is Shopify. */
  mapping?: {
    shopifyVariantId: string;
    threadfloVariantId: string;
    verified: boolean;
  } | null;
  price?: {
    retailMinor: number | null;
    wholesaleMinor: number | null;
    basis: "gst_exclusive" | "gst_inclusive" | null;
    source: Source;
  } | null;
  fabric?: { base: string; dyeable: boolean | null; source: Source } | null;
  reDye?: { costMinorPerPiece: number | null; source: Source } | null;
  purchaseTerms?: {
    supplierId: string;
    returnAllowed: boolean | null;
    returnByDate?: string | null;
    creditMinorPerPiece?: number | null;
    restockingFeeMinorPerPiece?: number | null;
    source: Source;
  } | null;
  otherLocations?: OtherLocation[];
  /** Free text. Data only; never echoed or interpreted. */
  note?: string | null;
};

export type FastMover = {
  subject: string;
  designId: string;
  category: string;
  colour: string | null;
  location: string;
  available: number | null;
  sold: number | null;
  salesCoverage: "complete_recorded_window" | "partial" | "missing";
  retailMinor: number | null;
  source: Source;
};

export type WholesaleBuyer = {
  id: string;
  /** Free text. Data only; never echoed. */
  name?: string | null;
  categoriesBought: string[];
  lastPurchaseAt: string | null;
  minLotUnits?: number | null;
  source: Source;
};

export type Festival = {
  id: string;
  name: string;
  startDate: string;
  endDate?: string | null;
  occasions: string[];
  source: Source;
};

export type DeadStockPolicy = {
  currency: string;
  priceEndings: number[];
  channels: Channel[];
  markdownStepsPercent: number[];
  slowStock?: {
    minSlowAge: number;
    maxSlowSold: number;
    minSlowAvailable: number;
  };
  festivalWindowDays?: number;
  staleAfterDays?: number;
  minLotUnits?: number;
  bundle?: {
    slowDiscountPercent: number;
    /** Category pairs that complement each other, e.g. ["saree", "blouse"]. */
    categoryPairs: [string, string][];
    /** Colour pairs that go together, e.g. ["maroon", "gold"]. */
    colourPairs: [string, string][];
    /** Colours that go with anything, e.g. ["gold", "off-white"]. */
    neutralColours: string[];
  } | null;
  source: Source;
};

export type DeadStockSnapshot = {
  business: string;
  asOf: string;
  policy: DeadStockPolicy;
  /** Costing & Pricing output designs (`analyzeCosting(...).designs`). */
  costing: Pick<DesignResult, "design" | "currency" | "cost" | "floors">[];
  items: SlowItem[];
  fastMovers: FastMover[];
  buyers: WholesaleBuyer[];
  festivals: Festival[];
};

export type OptionKind =
  | "hold_for_festival"
  | "bundle_with_fast_mover"
  | "markdown"
  | "wholesale_lot"
  | "rework_redye"
  | "return_to_supplier"
  | "move_location";

export type RescueOption = {
  rank: number;
  kind: OptionKind;
  label: string;
  units: number;
  priceMinorPerPiece: number | null;
  /** Cash expected back per piece after listed fees, or null when a figure is unknown. */
  cashRecoveredMinorPerPiece: number | null;
  cashRecoveredMinor: number | null;
  explicitCostMinor: number;
  coversExplicitCost: boolean | null;
  reasons: string[];
  unknowns: string[];
  evidence: string[];
};

export type ItemCase = {
  id: string;
  revision: string;
  kind: "dead_stock_rescue" | "dead_stock_abstained";
  status: "proposed" | "abstained";
  subject: string;
  message: string;
  reasonCodes: string[];
  evidence: string[];
  authorizedActions: [];
};

export type ItemResult = {
  subject: string;
  design: string;
  location: string;
  classification: "unsold" | "slow" | null;
  status: "proposed" | "abstained";
  reasonCodes: string[];
  explicitCostMinorPerPiece: number | null;
  floorMinorPerPiece: number | null;
  options: RescueOption[];
  case: ItemCase;
  caveats: string[];
};

export type DeadStockResult = {
  version: string;
  business: string;
  asOf: string;
  currency: string;
  items: ItemResult[];
  caveats: string[];
  authorizedActions: [];
};

const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const isCount = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 0;
const isMoney = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const ref = (s: Source) => `${s.kind}:${s.id}`;
const DAY = 86_400_000;
const days = (from: string, to: string) =>
  Math.floor((Date.parse(to) - Date.parse(from)) / DAY);
const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

const KIND_ORDER: OptionKind[] = [
  "hold_for_festival",
  "return_to_supplier",
  "move_location",
  "wholesale_lot",
  "bundle_with_fast_mover",
  "markdown",
  "rework_redye",
];

const CASH_NOTE =
  "Cash recovered is shown next to the explicit cost of the same units. It is not a profit figure; finance.profit is disabled.";

export function complementaryCategory(
  pairs: [string, string][],
  a: string,
  b: string,
) {
  return pairs.some(
    ([x, y]) =>
      (norm(x) === norm(a) && norm(y) === norm(b)) ||
      (norm(x) === norm(b) && norm(y) === norm(a)),
  );
}

export function colourGoesWith(
  rules: NonNullable<DeadStockPolicy["bundle"]>,
  a: string | null,
  b: string | null,
) {
  if (!a || !b) return false;
  if (
    rules.neutralColours.some((c) => norm(c) === norm(a) || norm(c) === norm(b))
  )
    return true;
  return complementaryCategory(rules.colourPairs, a, b);
}

function analyzeItem(
  item: SlowItem,
  snap: DeadStockSnapshot,
  costing: Map<string, DeadStockSnapshot["costing"][number]>,
  globalCaveats: string[],
): ItemResult {
  const policy = snap.policy;
  const endings = policy.priceEndings;
  const ps = item.productStock;
  const caveats: string[] = [];
  const abstain: string[] = [];
  const evidence = new Set<string>([ref(ps.source)]);
  if (ps.caseId) evidence.add(`product_stock_case:${ps.caseId}`);
  if (item.note)
    globalCaveats.push(
      "Merchant notes are stored as data and were not interpreted.",
    );

  // Evidence checks. Each failure abstains; unknown is never zero.
  if (ps.conflicts?.length) abstain.push("source_conflict");
  if (!ps.stockKnown || !isCount(ps.available))
    abstain.push("stock_unverified");
  if (ps.authority === "shopify" && !(item.mapping?.verified === true))
    abstain.push("variant_mapping_unverified");
  if (ps.salesCoverage !== "complete_recorded_window" || !isCount(ps.sold))
    abstain.push("insufficient_history");
  if (!isCount(ps.oldestAvailableDays)) abstain.push("source_missing");
  const staleAfter =
    policy.staleAfterDays ?? DEAD_STOCK_DEFAULTS.staleAfterDays;
  if (
    !Number.isFinite(Date.parse(ps.asOf)) ||
    days(ps.asOf, snap.asOf) > staleAfter
  )
    abstain.push("source_stale");

  const thresholds = policy.slowStock ?? REVIEW_POLICY;
  let classification: ItemResult["classification"] = null;
  if (!abstain.length) {
    const slow =
      ps.available! >= thresholds.minSlowAvailable &&
      ps.sold! <= thresholds.maxSlowSold &&
      ps.oldestAvailableDays! >= thresholds.minSlowAge;
    if (!slow) abstain.push("not_slow_by_thresholds");
    else classification = ps.sold === 0 ? "unsold" : "slow";
  }

  const c = costing.get(item.designId);
  const cost = c?.cost.perPieceMinor ?? null;
  if (!c) abstain.push("cost_unknown", "costing_design_missing");
  else if (!isMoney(cost)) abstain.push("cost_unknown");
  else if (c.currency !== policy.currency)
    abstain.push("source_conflict", "currency_mismatch");
  if (c && isMoney(cost)) evidence.add(`costing_pricing:${c.design}`);

  const channelFloorFor = (id: string | null | undefined) =>
    c?.floors.find((f) => f.channel === id)?.floorMinor ?? null;
  const knownFloors = (c?.floors ?? [])
    .map((f) => f.floorMinor)
    .filter((f): f is number => isMoney(f));
  // Floor for this variant: its channel's floor, or the highest floor when the channel is unknown, never below cost.
  const floor = isMoney(cost)
    ? Math.max(
        roundUpToPricePoint(cost, endings),
        channelFloorFor(item.channel) ?? Math.max(0, ...knownFloors),
      )
    : null;

  const reasonCodes = [...new Set(abstain)];
  const status: ItemResult["status"] = reasonCodes.length
    ? "abstained"
    : "proposed";
  const options: Omit<RescueOption, "rank">[] = [];

  if (status === "proposed") {
    const units = ps.available!;
    const unitCost = cost!;
    const fl = floor!;
    const myChannel =
      policy.channels.find((ch) => ch.id === item.channel) ?? null;
    const retail = item.price?.retailMinor;
    const exclusive = item.price?.basis === "gst_exclusive";
    if (item.price) evidence.add(ref(item.price.source));
    const add = (
      o: Omit<
        RescueOption,
        | "rank"
        | "explicitCostMinor"
        | "cashRecoveredMinor"
        | "coversExplicitCost"
      >,
    ) =>
      options.push({
        ...o,
        explicitCostMinor: unitCost * o.units,
        cashRecoveredMinor:
          o.cashRecoveredMinorPerPiece === null
            ? null
            : o.cashRecoveredMinorPerPiece * o.units,
        coversExplicitCost:
          o.cashRecoveredMinorPerPiece === null
            ? null
            : o.cashRecoveredMinorPerPiece >= unitCost,
      });
    const priceReason = (): string | null =>
      !isMoney(retail)
        ? "retail_price_unknown"
        : !exclusive
          ? "price_basis_not_gst_exclusive"
          : null;

    // 1. Hold for a festival that fits the design's occasion.
    const window =
      policy.festivalWindowDays ?? DEAD_STOCK_DEFAULTS.festivalWindowDays;
    const today = snap.asOf.slice(0, 10);
    const fitting = snap.festivals
      .filter((f) =>
        item.occasions.some((o) => f.occasions.map(norm).includes(norm(o))),
      )
      .filter((f) => {
        const until = days(today, f.startDate);
        const ongoing = until <= 0 && (f.endDate ?? f.startDate) >= today;
        return ongoing || (until > 0 && until <= window);
      })
      .sort(
        (a, b) =>
          a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id),
      );
    if (fitting.length) {
      const f = fitting[0];
      const until = days(today, f.startDate);
      add({
        kind: "hold_for_festival",
        label: `Hold at current price for ${f.name}`,
        units,
        priceMinorPerPiece: isMoney(retail) ? retail : null,
        cashRecoveredMinorPerPiece: null,
        reasons: [
          until > 0
            ? `${f.name} starts in ${until} days (${f.startDate}), within the ${window}-day festival window.`
            : `${f.name} is under way (from ${f.startDate}).`,
          `Design occasion fits: ${item.occasions.filter((o) => f.occasions.map(norm).includes(norm(o))).join(", ")}.`,
          "Review placement and photographs before the festival; consider the options below if it stays unsold afterwards.",
        ],
        unknowns: [
          "Holding cost is not listed.",
          "Sales during the festival are not forecast (forecast.demand is disabled).",
        ],
        evidence: [ref(f.source)],
      });
    }

    // 2. Markdown at or above the floor.
    const pr = priceReason();
    if (pr) caveats.push(`Markdown and bundle not priced: ${pr}.`);
    else {
      const steps = [...policy.markdownStepsPercent].sort((a, b) => a - b);
      let chosen: { step: number | null; price: number } | null = null;
      for (const step of steps) {
        const candidate = roundDownToPricePoint(
          retail! * (1 - step / 100),
          endings,
        );
        if (candidate === null || candidate < fl || candidate >= retail!)
          continue;
        chosen = { step, price: candidate };
        break;
      }
      if (!chosen && fl < retail!) chosen = { step: null, price: fl };
      if (chosen) {
        const fee = myChannel ? feeFor(chosen.price, myChannel) : null;
        add({
          kind: "markdown",
          label:
            chosen.step === null
              ? "Markdown to floor"
              : `Markdown ${chosen.step}%`,
          units,
          priceMinorPerPiece: chosen.price,
          cashRecoveredMinorPerPiece: fee === null ? null : chosen.price - fee,
          reasons: [
            chosen.step === null
              ? "Every configured step fell below the floor; the floor is the lowest price proposed."
              : `Smallest configured step (${chosen.step}%) that stays at or above the floor of ${fl} minor.`,
            `Floor from Costing & Pricing: never below the explicit cost of ${unitCost} minor per piece.`,
          ],
          unknowns:
            fee === null
              ? ["Channel is unknown, so the channel fee is not deducted."]
              : [],
          evidence: [`costing_pricing:${item.designId}`],
        });
      } else
        caveats.push(
          "Markdown not proposed: the current price is already at or below the floor.",
        );
    }

    // 3. Bundle with a fast mover (complementary category and colour).
    const rules = policy.bundle;
    if (!rules) caveats.push("Bundle rules are not set; no bundle proposed.");
    else if (!pr) {
      const partners = snap.fastMovers
        .filter(
          (f) =>
            f.subject !== item.subject &&
            f.location === item.location &&
            f.salesCoverage === "complete_recorded_window" &&
            isCount(f.available) &&
            f.available > 0 &&
            isCount(f.sold) &&
            isMoney(f.retailMinor) &&
            complementaryCategory(
              rules.categoryPairs,
              item.category,
              f.category,
            ) &&
            colourGoesWith(rules, item.colour, f.colour),
        )
        .sort(
          (a, b) => b.sold! - a.sold! || a.subject.localeCompare(b.subject),
        );
      const partner = partners[0];
      if (partner) {
        const slowPrice = roundDownToPricePoint(
          retail! * (1 - rules.slowDiscountPercent / 100),
          endings,
        );
        if (slowPrice !== null && slowPrice >= fl) {
          const bundleUnits = Math.min(units, partner.available!);
          // Conservative: the whole fixed fee is charged to the slow piece.
          const fee = myChannel
            ? Math.round((slowPrice * myChannel.feePercent) / 100) +
              myChannel.fixedFeeMinor
            : null;
          add({
            kind: "bundle_with_fast_mover",
            label: `Bundle with ${partner.subject}`,
            units: bundleUnits,
            priceMinorPerPiece: slowPrice,
            cashRecoveredMinorPerPiece: fee === null ? null : slowPrice - fee,
            reasons: [
              `${partner.subject} (${partner.category}, ${partner.colour}) recorded ${partner.sold} sold in its window at ${partner.location}; an observed pace, not a forecast.`,
              `Category pair ${item.category} + ${partner.category} and colour ${item.colour} + ${partner.colour} are in the merchant's bundle rules.`,
              `Only this variant is discounted (${rules.slowDiscountPercent}%), to ${slowPrice} minor, at or above the floor of ${fl} minor; the fast mover stays at ${partner.retailMinor} minor.`,
              `Units capped at the fast mover's ${partner.available} available.`,
            ],
            unknowns:
              fee === null
                ? ["Channel is unknown, so the channel fee is not deducted."]
                : [],
            evidence: [ref(partner.source), `costing_pricing:${item.designId}`],
          });
        } else
          caveats.push(
            "Bundle discount would take this variant below the floor; no bundle proposed.",
          );
      } else
        caveats.push(
          "No fast mover at this location matches the bundle category and colour rules.",
        );
    }

    // 4. Wholesale lot to buyers who bought this category.
    const minLot = policy.minLotUnits ?? DEAD_STOCK_DEFAULTS.minLotUnits;
    const buyers = snap.buyers
      .filter(
        (b) =>
          b.categoriesBought.map(norm).includes(norm(item.category)) &&
          (!isCount(b.minLotUnits) || b.minLotUnits <= units),
      )
      .sort(
        (a, b) =>
          String(b.lastPurchaseAt ?? "").localeCompare(
            String(a.lastPurchaseAt ?? ""),
          ) || a.id.localeCompare(b.id),
      );
    if (units < minLot)
      caveats.push(`Fewer than ${minLot} units; no wholesale lot proposed.`);
    else if (!buyers.length)
      caveats.push(
        `No listed wholesale buyer has bought ${item.category}; no lot proposed.`,
      );
    else {
      const wholesale = item.price?.wholesaleMinor;
      const lotPrice =
        isMoney(wholesale) && exclusive
          ? Math.max(wholesale, roundUpToPricePoint(unitCost, []))
          : null;
      add({
        kind: "wholesale_lot",
        label: `Wholesale lot of ${units} to ${buyers.length} past buyer(s) of ${item.category}`,
        units,
        priceMinorPerPiece: lotPrice,
        cashRecoveredMinorPerPiece: lotPrice,
        reasons: [
          `Buyers who bought ${item.category}, most recent first: ${buyers.map((b) => b.id).join(", ")}.`,
          lotPrice === null
            ? `Lot price to confirm; it must not go below the explicit cost of ${unitCost} minor per piece.`
            : lotPrice > (wholesale ?? 0)
              ? `Listed wholesale price is below explicit cost; lot price raised to cost (${lotPrice} minor).`
              : `At the listed wholesale price of ${lotPrice} minor per piece (GST-exclusive).`,
          "Staff contact the buyer themselves; nothing is sent.",
        ],
        unknowns: [
          ...(lotPrice === null
            ? ["Wholesale price is unknown or not GST-exclusive."]
            : []),
          "Freight to the buyer is not listed.",
        ],
        evidence: [...new Set(buyers.map((b) => ref(b.source)))],
      });
    }

    // 5. Re-dye or rework: only for a dyeable base with an explicit cost.
    const reDyeCost = item.reDye?.costMinorPerPiece;
    if (item.fabric?.dyeable === true && item.reDye && isMoney(reDyeCost)) {
      const newCost = unitCost + reDyeCost;
      const newFloors = policy.channels
        .map((ch) => channelFloor(newCost, ch))
        .filter((f): f is number => f !== null);
      const myNew = myChannel ? channelFloor(newCost, myChannel) : null;
      const newFloor = roundUpToPricePoint(
        Math.max(newCost, myNew ?? Math.max(0, ...newFloors)),
        endings,
      );
      const selling = snap.fastMovers
        .filter(
          (f) =>
            norm(f.category) === norm(item.category) &&
            f.colour &&
            norm(f.colour) !== norm(item.colour),
        )
        .sort(
          (a, b) =>
            (b.sold ?? 0) - (a.sold ?? 0) || a.subject.localeCompare(b.subject),
        )
        .map((f) => f.colour!);
      add({
        kind: "rework_redye",
        label: `Re-dye (${item.fabric.base})`,
        units,
        priceMinorPerPiece: newFloor,
        cashRecoveredMinorPerPiece: null,
        reasons: [
          `Fabric base ${item.fabric.base} is marked dyeable.`,
          `Explicit re-dye cost ${reDyeCost} minor per piece; new explicit cost ${newCost} minor, new floor ${newFloor} minor.`,
          ...(selling.length
            ? [
                `Colours recorded selling in ${item.category}: ${[...new Set(selling)].join(", ")} (observed, not a forecast).`,
              ]
            : []),
        ],
        unknowns: [
          "Sale price after re-dye is not known; cash recovered is not stated.",
        ],
        evidence: [ref(item.fabric.source), ref(item.reDye.source)],
      });
    } else if (item.fabric?.dyeable === true)
      caveats.push("Re-dye not proposed: the explicit re-dye cost is missing.");

    // 6. Return to supplier, only if the purchase terms allow it.
    const terms = item.purchaseTerms;
    if (terms?.returnAllowed === true) {
      const open = !terms.returnByDate || terms.returnByDate >= today;
      if (!open)
        caveats.push(`Supplier return window closed on ${terms.returnByDate}.`);
      else {
        const credit = terms.creditMinorPerPiece;
        const restock = terms.restockingFeeMinorPerPiece;
        const known =
          isMoney(credit) &&
          (restock === undefined || restock === null || isMoney(restock));
        const perPiece = known ? Math.max(0, credit! - (restock ?? 0)) : null;
        add({
          kind: "return_to_supplier",
          label: `Return to supplier ${terms.supplierId}`,
          units,
          priceMinorPerPiece: null,
          cashRecoveredMinorPerPiece: perPiece,
          reasons: [
            "Purchase terms explicitly allow returns.",
            terms.returnByDate
              ? `Return by ${terms.returnByDate}.`
              : "No return deadline listed.",
          ],
          unknowns: [
            ...(isMoney(credit) ? [] : ["Credit per piece is not listed."]),
            ...(restock === undefined ? ["Restocking fee is not listed."] : []),
            "Return freight is not listed.",
          ],
          evidence: [ref(terms.source)],
        });
      }
    } else if (terms && terms.returnAllowed === null)
      caveats.push(
        "Supplier return terms are unknown; return to supplier is not proposed.",
      );

    // 7. Move to another channel or branch with a better observed pace.
    const moves = (item.otherLocations ?? [])
      .filter(
        (o) =>
          o.location !== item.location &&
          o.salesCoverage === "complete_recorded_window" &&
          o.window.from === ps.window.from &&
          o.window.to === ps.window.to &&
          isCount(o.sold) &&
          o.sold > ps.sold!,
      )
      .sort(
        (a, b) => b.sold! - a.sold! || a.location.localeCompare(b.location),
      );
    const move = moves[0];
    if (move) {
      const dest = policy.channels.find((ch) => ch.id === move.channel) ?? null;
      const transfer = move.transferCostMinorPerPiece;
      const moveUnits = Math.min(units, move.sold!);
      const perPiece =
        isMoney(retail) &&
        exclusive &&
        dest &&
        isMoney(transfer) &&
        retail! >= fl
          ? retail! - feeFor(retail!, dest) - transfer
          : null;
      add({
        kind: "move_location",
        label: `Move ${moveUnits} to ${move.location} (${move.kind})`,
        units: moveUnits,
        priceMinorPerPiece: isMoney(retail) ? retail! : null,
        cashRecoveredMinorPerPiece: perPiece,
        reasons: [
          `${move.location} recorded ${move.sold} sold of this exact variant in the same window, against ${ps.sold} here; an observed pace, not a forecast.`,
          `Units capped at what ${move.location} recorded selling.`,
        ],
        unknowns: [
          ...(isMoney(transfer) ? [] : ["Transfer cost is not listed."]),
          ...(dest ? [] : ["Destination channel fee is not listed."]),
          ...(isMoney(retail) && exclusive
            ? []
            : ["Retail price is unknown or not GST-exclusive."]),
        ],
        evidence: [ref(move.source)],
      });
    }
  }

  // Ranking (agent's choice): a fitting festival first, then known cash recovered as a share of
  // explicit cost (highest first), then options whose cash figure is unknown, in a fixed order.
  const ratio = (o: Omit<RescueOption, "rank">) =>
    o.cashRecoveredMinorPerPiece === null || !cost
      ? null
      : o.cashRecoveredMinorPerPiece / cost;
  const ranked = options
    .sort((a, b) => {
      const fa = a.kind === "hold_for_festival" ? 0 : 1;
      const fb = b.kind === "hold_for_festival" ? 0 : 1;
      if (fa !== fb) return fa - fb;
      const ra = ratio(a),
        rb = ratio(b);
      if (ra !== null && rb !== null && ra !== rb) return rb - ra;
      if ((ra === null) !== (rb === null)) return ra === null ? 1 : -1;
      return KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    })
    .map((o, i) => ({ rank: i + 1, ...o }));

  for (const o of ranked) for (const e of o.evidence) evidence.add(e);
  const ev = [...evidence].sort();
  const message =
    status === "abstained"
      ? `No rescue options proposed for ${item.subject}: ${reasonCodes.join(", ")}.`
      : `${ranked.length} rescue option(s) for ${item.subject} (${classification}, ${ps.available} available, oldest ${ps.oldestAvailableDays} days). None below the explicit cost of ${cost} minor per piece.`;
  if (status === "proposed") caveats.push(CASH_NOTE);
  return {
    subject: item.subject,
    design: item.designId,
    location: item.location,
    classification,
    status,
    reasonCodes,
    explicitCostMinorPerPiece: isMoney(cost) ? cost : null,
    floorMinorPerPiece: status === "proposed" ? floor : null,
    options: ranked,
    case: {
      id: sha([DEAD_STOCK_VERSION, item.subject, item.location]),
      revision: sha([status, reasonCodes, ranked, ev]),
      kind:
        status === "proposed" ? "dead_stock_rescue" : "dead_stock_abstained",
      status,
      subject: item.subject,
      message,
      reasonCodes:
        status === "proposed" ? ranked.map((o) => o.kind) : reasonCodes,
      evidence: ev,
      authorizedActions: [],
    },
    caveats: [...new Set(caveats)],
  };
}

export function analyzeDeadStock(snapshot: DeadStockSnapshot): DeadStockResult {
  const caveats: string[] = [
    "Each variant is analysed on its own; variants are never pooled (INT-CORE-002).",
  ];
  const costing = new Map<string, DeadStockSnapshot["costing"][number]>();
  const badCosting = new Set<string>();
  for (const c of snapshot.costing) {
    const prior = costing.get(c.design);
    if (prior && JSON.stringify(prior) !== JSON.stringify(c))
      badCosting.add(c.design);
    costing.set(c.design, c);
  }
  for (const id of badCosting) costing.delete(id);
  const seen = new Map<string, { item: SlowItem; body: string }>();
  const conflicted = new Set<string>();
  for (const item of snapshot.items) {
    const key = `${item.subject}@${item.location}`;
    const body = JSON.stringify(item);
    const prior = seen.get(key);
    if (!prior) seen.set(key, { item, body });
    else if (prior.body !== body) conflicted.add(key);
  }
  const items = [...seen.entries()].map(([key, { item }]) => {
    if (conflicted.has(key) || badCosting.has(item.designId)) {
      const reasonCodes = ["source_conflict"];
      return {
        subject: item.subject,
        design: item.designId,
        location: item.location,
        classification: null,
        status: "abstained" as const,
        reasonCodes,
        explicitCostMinorPerPiece: null,
        floorMinorPerPiece: null,
        options: [],
        case: {
          id: sha([DEAD_STOCK_VERSION, item.subject, item.location]),
          revision: sha(["abstained", reasonCodes]),
          kind: "dead_stock_abstained" as const,
          status: "abstained" as const,
          subject: item.subject,
          message: `No rescue options proposed for ${item.subject}: conflicting inputs.`,
          reasonCodes,
          evidence: [],
          authorizedActions: [] as [],
        },
        caveats: [],
      };
    }
    return analyzeItem(item, snapshot, costing, caveats);
  });
  return {
    version: DEAD_STOCK_VERSION,
    business: snapshot.business,
    asOf: snapshot.asOf,
    currency: snapshot.policy.currency,
    items: items.sort(
      (a, b) =>
        a.subject.localeCompare(b.subject) ||
        a.location.localeCompare(b.location),
    ),
    caveats: [...new Set(caveats)],
    authorizedActions: [],
  };
}
