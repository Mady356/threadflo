/**
 * Materials plan (INT-AGT-008 capability 9, build-for-review only).
 *
 * Explodes the merchant's bill of materials over the production plan (pieces per
 * design and size, with the stage dates the Festive Planner computed), nets the
 * requirement against stock on hand and open purchase orders, and proposes a
 * purchase-by date from each supplier's lead time.
 *
 * `purchase.draft` is disabled in `lib/intelligence/capabilities.ts`, so the
 * output is a proposed list only. It never creates a purchase draft, order or
 * request, and never contacts a supplier. Pure and deterministic.
 *
 * Adapter contract (proposed):
 * - `plan[]`: one row per design and size. Pieces are the merchant's split of the
 *   Festive Planner's `quantity.toMake`; stage dates are its milestones
 *   (`dyeing_start`, `karigar_issue`). `planRowsFromFestive` builds these rows.
 * - `materials[]`: item-master rows (`item_master.id`, `default_unit`,
 *   `current_stock_quantity`, `supplier_id`). Lead time is a proposed field.
 * - `openPurchaseOrders[]`: `order_requests` with `status` in sent, accepted or
 *   partial, joined to `order_items`; outstanding = ordered − received.
 * - `bom[]`: not recorded in Threadflo today; a proposed merchant-entered table.
 */
import {
  addCalendarDays,
  businessDateAt,
  businessTimezone,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import { CAPABILITIES } from "../capabilities";
import {
  amount,
  daysBetween,
  fromMilli,
  hash,
  label,
  norm,
  toMilli,
  uniqueSorted,
  whole,
  type PlannerCaveat,
} from "../planner-shared";
import type { FestivePlannerOutput } from "./types";

export const MATERIALS_PLAN_SCHEMA = "materials-plan-snapshot-v1";
export const MATERIALS_PLAN_VERSION = "materials-plan-v1";
export const MATERIALS_PLAN_NOTICE =
  "Proposed purchase list only. purchase.draft is disabled, so no purchase draft, order or supplier " +
  "message is created. Quantities come from the merchant's bill of materials, not a forecast.";

/** The stage by which a material must be in hand. */
export type NeedStage = "dyeing_start" | "karigar_issue";

export type PlanRow = {
  id: string;
  designId: string;
  size: string;
  pieces: number;
  stageDates: Partial<Record<NeedStage, string | null>>;
  /** Festive plan fingerprint or other source id. */
  sourceId?: string;
};

export type BomLine = {
  id: string;
  designId: string;
  /** `null` = every size of the design. */
  size: string | null;
  materialId: string;
  /** Per finished piece, in the material's unit. `null` = not recorded. */
  quantityPerPiece: number | null;
  unit: string;
  neededAt: NeedStage;
  /** Explicit allowance for wastage, 0 to 50. Omit for none. */
  wastagePct?: number | null;
};

export type MaterialKind =
  | "fabric"
  | "lining"
  | "thread"
  | "zari"
  | "dye"
  | "buttons"
  | "latkans"
  | "other";

export type MaterialRow = {
  id: string;
  name: string;
  kind: MaterialKind;
  unit: string;
  /** `null` = not supplied (unknown), never zero. */
  onHand: number | null;
  supplierId: string | null;
  /** Supplier lead time in days. `null` = unknown. */
  leadTimeDays: number | null;
};

export type OpenPurchaseOrder = {
  id: string;
  materialId: string;
  /** Outstanding quantity (ordered − received). */
  outstanding: number;
  unit: string;
  expectedOn: string | null;
};

export type MaterialsPlanSnapshot = {
  schema: typeof MATERIALS_PLAN_SCHEMA;
  businessId: string;
  timezone?: string | null;
  asOf: string;
  policy: { atRiskBufferDays: number };
  plan: PlanRow[];
  bom: BomLine[];
  materials: MaterialRow[];
  openPurchaseOrders: OpenPurchaseOrder[] | null;
};

export type ProposalStatus =
  "covered" | "on_track" | "at_risk" | "too_late" | "unknown";

export type ProposedPurchase = {
  fingerprint: string;
  revision: string;
  materialId: string;
  materialName: string;
  kind: MaterialKind | null;
  unit: string;
  /** First date the material falls short (or, when covered, first need date). */
  needBy: string | null;
  required: number | null;
  onHand: number | null;
  /** Open purchase orders expected on or before the need-by date. */
  openPoByNeed: number;
  /** Open purchase orders with no expected date: shown, not counted. */
  openPoUndated: number;
  shortfall: number | null;
  purchaseBy: string | null;
  supplierId: string | null;
  status: ProposalStatus;
  reasons: string[];
  /** Need dates and quantities, earliest first. */
  needs: Array<{ needBy: string | null; quantity: number; stage: NeedStage }>;
  evidence: string[];
  authorizedActions: [];
};

export type MaterialsPlanOutput = {
  agent: "materials-plan";
  version: typeof MATERIALS_PLAN_VERSION;
  businessId: string;
  today: string;
  /** Always false while `purchase.draft` is disabled. */
  purchaseDraftEnabled: boolean;
  proposals: ProposedPurchase[];
  unplanned: Array<{ planRowId: string; reason: string }>;
  caveats: PlannerCaveat[];
  notice: string;
  authorizedActions: [];
};

const purchaseDraftEnabled = () =>
  CAPABILITIES.find((c) => c.id === "purchase.draft")?.enabled === true;

/**
 * Builds plan rows from Festive Planner output and an explicit merchant split of
 * each category's quantity into designs and sizes. Plans without a toMake figure
 * yield no rows.
 */
export function planRowsFromFestive(
  festive: Pick<FestivePlannerOutput, "plans">,
  splits: Array<{
    eventId: string;
    category: string;
    lines: Array<{ designId: string; size: string; pieces: number }>;
  }>,
): {
  rows: PlanRow[];
  skipped: Array<{ eventId: string; category: string; reason: string }>;
} {
  const rows: PlanRow[] = [];
  const skipped: Array<{ eventId: string; category: string; reason: string }> =
    [];
  for (const split of splits) {
    const plan = festive.plans.find(
      (p) =>
        p.eventId === split.eventId &&
        norm(p.category) === norm(split.category),
    );
    if (!plan) {
      skipped.push({
        eventId: split.eventId,
        category: split.category,
        reason: "festive_plan_missing",
      });
      continue;
    }
    const toMake = plan.quantity.toMake;
    if (toMake === null) {
      skipped.push({
        eventId: split.eventId,
        category: split.category,
        reason: "festive_quantity_unknown",
      });
      continue;
    }
    const total = split.lines.reduce(
      (sum, l) => sum + (whole(l.pieces) ? l.pieces : 0),
      0,
    );
    if (total !== toMake) {
      skipped.push({
        eventId: split.eventId,
        category: split.category,
        reason: "split_does_not_match_to_make",
      });
      continue;
    }
    const date = (key: NeedStage) =>
      plan.milestones.find((m) => m.key === key)?.date ?? null;
    for (const line of split.lines)
      rows.push({
        id: `${plan.fingerprint}:${line.designId}:${line.size}`,
        designId: line.designId,
        size: line.size,
        pieces: line.pieces,
        stageDates: {
          dyeing_start: date("dyeing_start"),
          karigar_issue: date("karigar_issue"),
        },
        sourceId: plan.fingerprint,
      });
  }
  return { rows, skipped };
}

export function planMaterials(
  snapshot: MaterialsPlanSnapshot,
): MaterialsPlanOutput {
  const timezone = businessTimezone(snapshot.timezone);
  const today = businessDateAt(snapshot.asOf, timezone);
  const buffer = whole(snapshot.policy?.atRiskBufferDays)
    ? snapshot.policy.atRiskBufferDays
    : 7;
  const caveats: PlannerCaveat[] = [];
  const materials = new Map(snapshot.materials.map((m) => [m.id, m]));
  const unplanned: MaterialsPlanOutput["unplanned"] = [];

  type Need = {
    needBy: string | null;
    milli: number;
    stage: NeedStage;
    evidence: string[];
  };
  type Acc = { needs: Need[]; reasons: Set<string>; evidence: Set<string> };
  const byMaterial = new Map<string, Acc>();
  const accFor = (id: string) => {
    const acc = byMaterial.get(id) ?? {
      needs: [],
      reasons: new Set<string>(),
      evidence: new Set<string>(),
    };
    byMaterial.set(id, acc);
    return acc;
  };

  for (const row of [...snapshot.plan].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    if (!whole(row.pieces) || row.pieces < 1) {
      unplanned.push({ planRowId: row.id, reason: "invalid_pieces" });
      continue;
    }
    const lines = snapshot.bom.filter(
      (b) =>
        b.designId === row.designId &&
        (b.size === null || norm(b.size) === norm(row.size)),
    );
    if (!lines.length) {
      unplanned.push({ planRowId: row.id, reason: "bom_missing" });
      continue;
    }
    for (const line of lines) {
      const acc = accFor(line.materialId);
      acc.evidence.add(row.id).add(line.id);
      const material = materials.get(line.materialId);
      if (!material) {
        acc.reasons.add("material_unknown");
        continue;
      }
      if (norm(material.unit) !== norm(line.unit)) {
        acc.reasons.add("unit_mismatch");
        continue;
      }
      if (
        line.quantityPerPiece === null ||
        line.quantityPerPiece === undefined
      ) {
        acc.reasons.add("bom_quantity_missing");
        continue;
      }
      if (!amount(line.quantityPerPiece)) {
        acc.reasons.add("bom_quantity_invalid");
        continue;
      }
      let milli = toMilli(line.quantityPerPiece) * row.pieces;
      if (line.wastagePct !== undefined && line.wastagePct !== null) {
        if (amount(line.wastagePct) && line.wastagePct <= 50)
          milli = Math.ceil(
            (milli * (10_000 + Math.round(line.wastagePct * 100))) / 10_000,
          );
        else acc.reasons.add("wastage_invalid");
      }
      const date = row.stageDates?.[line.neededAt];
      const needBy = isCalendarDate(date) ? date : null;
      if (!needBy) acc.reasons.add("need_date_unknown");
      acc.needs.push({
        needBy,
        milli,
        stage: line.neededAt,
        evidence: [row.id, line.id],
      });
    }
  }

  const pos = snapshot.openPurchaseOrders;
  if (pos === null)
    caveats.push({
      code: "open_purchase_orders_not_supplied",
      detail:
        "Open purchase orders were not supplied; nothing on order is counted.",
      evidence: [],
    });

  const proposals: ProposedPurchase[] = [];
  for (const [materialId, acc] of [...byMaterial.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const material = materials.get(materialId) ?? null;
    const reasons = new Set(acc.reasons);
    const needs = [...acc.needs].sort(
      (a, b) =>
        (a.needBy ?? "9999").localeCompare(b.needBy ?? "9999") ||
        a.stage.localeCompare(b.stage),
    );
    const blocked = [
      "material_unknown",
      "unit_mismatch",
      "bom_quantity_missing",
      "bom_quantity_invalid",
      "wastage_invalid",
    ].some((r) => reasons.has(r));
    const requiredMilli = blocked
      ? null
      : needs.reduce((sum, n) => sum + n.milli, 0);
    const needBy = needs.find((n) => n.needBy)?.needBy ?? null;
    const onHandMilli =
      material && amount(material.onHand) ? toMilli(material.onHand) : null;
    if (material && onHandMilli === null) reasons.add("stock_unknown");

    // Open POs in the material's unit. Dated ones count from their expected date;
    // undated ones are shown but never counted as arriving.
    const dated: Array<{ on: string; milli: number }> = [];
    let poUndated = 0;
    for (const po of pos ?? []) {
      if (po.materialId !== materialId) continue;
      if (
        !material ||
        norm(po.unit) !== norm(material.unit) ||
        !amount(po.outstanding)
      ) {
        reasons.add("purchase_order_unit_mismatch");
        continue;
      }
      acc.evidence.add(po.id);
      if (isCalendarDate(po.expectedOn))
        dated.push({ on: po.expectedOn, milli: toMilli(po.outstanding) });
      else poUndated += toMilli(po.outstanding);
    }
    if (poUndated) reasons.add("purchase_order_date_unknown");

    // Net chronologically: at each need date, cumulative need against stock plus
    // POs due by then. The first short date sets purchase-by.
    let shortfallMilli: number | null = null;
    let firstShort: string | null = null;
    let undatedShort = false;
    const lastDated =
      [...needs].reverse().find((n) => n.needBy)?.needBy ?? null;
    const poByNeed = dated
      .filter((po) => lastDated !== null && po.on <= lastDated)
      .reduce((sum, po) => sum + po.milli, 0);
    if (dated.some((po) => lastDated !== null && po.on > lastDated))
      reasons.add("purchase_order_after_need_by");
    if (requiredMilli !== null && onHandMilli !== null) {
      let cumulative = 0;
      let worst = 0;
      for (const need of needs) {
        cumulative += need.milli;
        const arrived = dated
          .filter((po) => need.needBy === null || po.on <= need.needBy)
          .reduce((sum, po) => sum + po.milli, 0);
        const short = Math.max(0, cumulative - onHandMilli - arrived);
        if (short > 0 && firstShort === null) {
          if (need.needBy) firstShort = need.needBy;
          else undatedShort = true;
        }
        worst = Math.max(worst, short);
      }
      shortfallMilli = worst;
    }
    const lead = material?.leadTimeDays;
    const leadKnown = whole(lead) && lead <= 365;
    if (material && !leadKnown) reasons.add("lead_time_unknown");
    const purchaseBy =
      firstShort && leadKnown ? addCalendarDays(firstShort, -lead) : null;
    let status: ProposalStatus;
    if (shortfallMilli === null) status = "unknown";
    else if (shortfallMilli === 0) status = "covered";
    else if (purchaseBy === null || undatedShort) status = "unknown";
    else {
      const days = daysBetween(today, purchaseBy);
      status = days < 0 ? "too_late" : days <= buffer ? "at_risk" : "on_track";
    }
    const body = {
      materialId,
      materialName: label(material?.name ?? materialId),
      kind: material?.kind ?? null,
      unit: label(material?.unit ?? "", 12),
      needBy: firstShort ?? needBy,
      required: requiredMilli === null ? null : fromMilli(requiredMilli),
      onHand: onHandMilli === null ? null : fromMilli(onHandMilli),
      openPoByNeed: fromMilli(poByNeed),
      openPoUndated: fromMilli(poUndated),
      shortfall: shortfallMilli === null ? null : fromMilli(shortfallMilli),
      purchaseBy,
      supplierId: material?.supplierId ?? null,
      status,
      reasons: [...reasons].sort(),
      needs: needs
        .reduce<Need[]>((merged, n) => {
          const last = merged[merged.length - 1];
          if (last && last.needBy === n.needBy && last.stage === n.stage)
            last.milli += n.milli;
          else merged.push({ ...n });
          return merged;
        }, [])
        .map((n) => ({
          needBy: n.needBy,
          quantity: fromMilli(n.milli),
          stage: n.stage,
        })),
      evidence: uniqueSorted(acc.evidence),
    };
    proposals.push({
      fingerprint: hash(["materials-plan", snapshot.businessId, materialId]),
      revision: hash(body),
      ...body,
      authorizedActions: [],
    });
  }

  return {
    agent: "materials-plan",
    version: MATERIALS_PLAN_VERSION,
    businessId: snapshot.businessId,
    today,
    purchaseDraftEnabled: purchaseDraftEnabled(),
    proposals,
    unplanned,
    caveats,
    notice: MATERIALS_PLAN_NOTICE,
    authorizedActions: [],
  };
}
