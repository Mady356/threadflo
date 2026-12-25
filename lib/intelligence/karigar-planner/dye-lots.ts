/**
 * Dye-lot planning and shade tracking (INT-AGT-008 capability 7, build-for-review only).
 *
 * Groups pending colour orders into dye lots of one shade on one fabric base,
 * within vat capacity, earliest due first. A set's components (kurta, dupatta,
 * bottom) and one wholesale buyer's orders for a shade are kept in one lot when
 * they fit. A repeat order that cannot come from the earlier lot is flagged
 * `shade_lot_mismatch_risk`. Each piece is traced to its proposed lot so later QC
 * can follow a shade complaint back.
 *
 * A proposal only: no dyer job is issued and no record is written. Order notes
 * are never read. Pure and deterministic.
 *
 * Adapter contract (proposed): `orders[]` is a projection of dyer-stage work
 * waiting to be issued (`ProductionJob.stage = "dyer"` / Production `Job.process`
 * for dyeing, with metres from `Job.inputs[]`) joined to sales-order lines for the
 * buyer and set. Shade codes, fabric base, set ids and lot ids are not recorded in
 * Threadflo today; they are proposed fields. `priorLots[]` would come from the
 * proposed lot id carried on earlier dyer Job Receive outputs.
 */
import { isCalendarDate } from "../../threadflo/business-calendar";
import {
  fromMilli,
  hash,
  label,
  norm,
  amount,
  toMilli,
  uniqueSorted,
  type PlannerCaveat,
} from "../planner-shared";

export const DYE_LOTS_SCHEMA = "dye-lots-snapshot-v1";
export const DYE_LOTS_VERSION = "dye-lots-v1";
export const DYE_LOTS_NOTICE =
  "Proposed dye lots only. No dyer job is issued, no fabric is moved and no record is changed.";

export type Vat = {
  id: string;
  capacityMetres: number;
  /** Fabric bases this vat takes. `null` or empty = any base. */
  bases?: string[] | null;
};

export type ColourOrder = {
  id: string;
  shadeCode: string;
  fabricBase: string;
  metres: number;
  due: string | null;
  /** Orders sharing a set id are one outfit's components. */
  setId?: string | null;
  component?: string | null;
  /** Wholesale buyer; one buyer's orders for one shade stay together. */
  buyerId?: string | null;
  /** A repeat of an earlier dyed lot. */
  repeatOfLotId?: string | null;
  pieceIds?: string[];
  /** Untrusted free text. Never read. */
  notes?: string;
};

export type PriorLot = {
  lotId: string;
  shadeCode: string;
  fabricBase: string;
  dyedOn: string;
  /** Dyed metres still unused from this lot. `null` = unknown. */
  remainingMetres: number | null;
};

export type DyeLotsSnapshot = {
  schema: typeof DYE_LOTS_SCHEMA;
  businessId: string;
  asOf: string;
  vats: Vat[];
  orders: ColourOrder[];
  priorLots: PriorLot[];
};

export type LotFlag =
  | "set_split_across_lots"
  | "buyer_split_across_lots"
  | "order_split_across_lots"
  | "set_components_differ_in_shade_or_base";

export type DyeLot = {
  fingerprint: string;
  revision: string;
  lotId: string;
  shadeCode: string;
  fabricBase: string;
  capacityMetres: number;
  metres: number;
  earliestDue: string | null;
  members: Array<{ orderId: string; metres: number; part: boolean }>;
  flags: LotFlag[];
  authorizedActions: [];
};

export type OrderPlacement = {
  fingerprint: string;
  orderId: string;
  status: "lotted" | "split" | "from_prior_lot" | "abstained";
  lotIds: string[];
  reasons: string[];
  authorizedActions: [];
};

export type PieceTrace = {
  pieceId: string;
  orderId: string;
  lotId: string | null;
  candidateLotIds: string[];
  trace: "single_lot" | "prior_lot" | "ambiguous_split" | "not_lotted";
};

export type DyeLotsOutput = {
  agent: "dye-lots";
  version: typeof DYE_LOTS_VERSION;
  businessId: string;
  lots: DyeLot[];
  orders: OrderPlacement[];
  pieces: PieceTrace[];
  caveats: PlannerCaveat[];
  notice: string;
  authorizedActions: [];
};

type Valid = ColourOrder & {
  milli: number;
  shade: string;
  base: string;
  key: string;
};

export function planDyeLots(snapshot: DyeLotsSnapshot): DyeLotsOutput {
  const caveats: PlannerCaveat[] = [];
  const placements = new Map<string, OrderPlacement>();
  const place = (
    orderId: string,
    status: OrderPlacement["status"],
    lotIds: string[],
    reasons: string[],
  ) =>
    placements.set(orderId, {
      fingerprint: hash(["dye-order", snapshot.businessId, orderId]),
      orderId,
      status,
      lotIds: uniqueSorted(lotIds),
      reasons: uniqueSorted(reasons),
      authorizedActions: [],
    });

  const capacityFor = (base: string): number | null => {
    let best: number | null = null;
    for (const vat of snapshot.vats) {
      if (!amount(vat.capacityMetres) || vat.capacityMetres <= 0) continue;
      const bases = (vat.bases ?? []).map(norm);
      if (bases.length && !bases.includes(base)) continue;
      const milli = toMilli(vat.capacityMetres);
      if (best === null || milli > best) best = milli;
    }
    return best;
  };

  const priorLots = new Map(snapshot.priorLots.map((lot) => [lot.lotId, lot]));
  const seen = new Set<string>();
  const valid: Valid[] = [];
  const priorRemaining = new Map<string, number | null>(
    snapshot.priorLots.map((lot) => [
      lot.lotId,
      amount(lot.remainingMetres) ? toMilli(lot.remainingMetres) : null,
    ]),
  );
  for (const order of [...snapshot.orders].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    if (seen.has(order.id)) {
      caveats.push({
        code: "duplicate_order",
        detail: "An order is listed twice; the second row is ignored.",
        evidence: [order.id],
      });
      continue;
    }
    seen.add(order.id);
    const shade = norm(order.shadeCode);
    const base = norm(order.fabricBase);
    if (!shade) {
      place(order.id, "abstained", [], ["shade_code_missing"]);
      continue;
    }
    if (!base) {
      place(order.id, "abstained", [], ["fabric_base_missing"]);
      continue;
    }
    if (!amount(order.metres) || toMilli(order.metres) <= 0) {
      place(order.id, "abstained", [], ["metres_invalid"]);
      continue;
    }
    if (capacityFor(base) === null) {
      place(order.id, "abstained", [], ["no_vat_for_base"]);
      continue;
    }
    const milli = toMilli(order.metres);
    // A repeat order: serve from the earlier lot if enough dyed fabric is left.
    if (order.repeatOfLotId) {
      const prior = priorLots.get(order.repeatOfLotId);
      const left = priorRemaining.get(order.repeatOfLotId);
      if (
        prior &&
        norm(prior.shadeCode) === shade &&
        norm(prior.fabricBase) === base &&
        left !== null &&
        left !== undefined &&
        left >= milli
      ) {
        priorRemaining.set(order.repeatOfLotId, left - milli);
        place(order.id, "from_prior_lot", [prior.lotId], ["matches_prior_lot"]);
        continue;
      }
    }
    valid.push({ ...order, milli, shade, base, key: `${shade}\u0000${base}` });
  }

  // Bundles: a set's components and a buyer's orders, for one shade on one base.
  const parent = new Map<string, string>(valid.map((o) => [o.id, o.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)].sort();
    if (x !== y) parent.set(y, x);
  };
  const byGroup = new Map<string, Valid[]>();
  for (const order of valid) {
    if (order.setId)
      byGroup.set(`set\u0000${order.setId}`, [
        ...(byGroup.get(`set\u0000${order.setId}`) ?? []),
        order,
      ]);
    if (order.buyerId)
      byGroup.set(`buyer\u0000${order.buyerId}\u0000${order.key}`, [
        ...(byGroup.get(`buyer\u0000${order.buyerId}\u0000${order.key}`) ?? []),
        order,
      ]);
  }
  const setDiffers = new Set<string>();
  for (const [group, members] of byGroup) {
    const keys = new Set(members.map((m) => m.key));
    if (group.startsWith("set\u0000") && keys.size > 1)
      for (const m of members) setDiffers.add(m.id);
    for (const key of keys) {
      const same = members.filter((m) => m.key === key);
      for (const m of same.slice(1)) union(same[0].id, m.id);
    }
  }
  const bundles = new Map<string, Valid[]>();
  for (const order of valid)
    bundles.set(find(order.id), [
      ...(bundles.get(find(order.id)) ?? []),
      order,
    ]);
  const ordered = [...bundles.values()]
    .map((members) =>
      members.sort(
        (a, b) =>
          (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
          a.id.localeCompare(b.id),
      ),
    )
    .sort(
      (a, b) =>
        (a[0].due ?? "9999").localeCompare(b[0].due ?? "9999") ||
        a[0].id.localeCompare(b[0].id),
    );

  type Open = {
    shade: string;
    base: string;
    shadeCode: string;
    fabricBase: string;
    capacity: number;
    used: number;
    members: Array<{ order: Valid; milli: number; part: boolean }>;
  };
  const lots: Open[] = [];
  const lotsOf = new Map<string, Open[]>();
  const newLot = (order: Valid): Open => {
    const lot: Open = {
      shade: order.shade,
      base: order.base,
      shadeCode: label(order.shadeCode, 40),
      fabricBase: label(order.fabricBase, 40),
      capacity: capacityFor(order.base)!,
      used: 0,
      members: [],
    };
    lots.push(lot);
    return lot;
  };
  const add = (lot: Open, order: Valid, milli: number, part: boolean) => {
    lot.used += milli;
    lot.members.push({ order, milli, part });
    lotsOf.set(order.id, [...(lotsOf.get(order.id) ?? []), lot]);
  };

  for (const bundle of ordered) {
    const shade = bundle[0].shade;
    const base = bundle[0].base;
    const total = bundle.reduce((sum, o) => sum + o.milli, 0);
    const capacity = capacityFor(base)!;
    const open = lots.filter((l) => l.shade === shade && l.base === base);
    // Whole bundle into the first lot with room; else a fresh lot if it fits one vat.
    const room = open.find((l) => l.capacity - l.used >= total);
    if (room || total <= capacity) {
      const lot = room ?? newLot(bundle[0]);
      for (const order of bundle) add(lot, order, order.milli, false);
      continue;
    }
    // Too big for one vat: fill earliest due first, splitting where needed.
    for (const order of bundle) {
      let left = order.milli;
      while (left > 0) {
        const lot =
          lots.find(
            (l) => l.shade === shade && l.base === base && l.capacity > l.used,
          ) ?? newLot(order);
        const take = Math.min(left, lot.capacity - lot.used);
        add(lot, order, take, take < order.milli);
        left -= take;
      }
    }
  }

  // Lot identity: stable for the shade, base and first order; revision tracks members.
  const lotId = new Map<Open, string>();
  const output: DyeLot[] = [];
  const seq = new Map<string, number>();
  for (const lot of lots) {
    const first = lot.members[0].order.id;
    const seqKey = `${lot.shade}\u0000${lot.base}\u0000${first}`;
    const n = (seq.get(seqKey) ?? 0) + 1;
    seq.set(seqKey, n);
    const fingerprint = hash([
      "dye-lot",
      snapshot.businessId,
      lot.shade,
      lot.base,
      first,
      n,
    ]);
    lotId.set(lot, `DL-${fingerprint.slice(0, 8).toUpperCase()}`);
    output.push({
      fingerprint,
      revision: "",
      lotId: lotId.get(lot)!,
      shadeCode: lot.shadeCode,
      fabricBase: lot.fabricBase,
      capacityMetres: fromMilli(lot.capacity),
      metres: fromMilli(lot.used),
      earliestDue:
        lot.members
          .map((m) => (isCalendarDate(m.order.due) ? m.order.due : null))
          .filter((d): d is string => d !== null)
          .sort()[0] ?? null,
      members: lot.members.map((m) => ({
        orderId: m.order.id,
        metres: fromMilli(m.milli),
        part: m.part,
      })),
      flags: [],
      authorizedActions: [],
    });
  }

  // Placement and flags.
  const lotFlags = new Map<string, Set<LotFlag>>();
  const flag = (id: string, value: LotFlag) =>
    lotFlags.set(id, (lotFlags.get(id) ?? new Set()).add(value));
  for (const order of valid) {
    const ids = uniqueSorted(
      (lotsOf.get(order.id) ?? []).map((l) => lotId.get(l)!),
    );
    const reasons: string[] = [];
    if (!isCalendarDate(order.due)) reasons.push("due_missing");
    if (ids.length > 1) {
      reasons.push("order_split_across_lots");
      ids.forEach((id) => flag(id, "order_split_across_lots"));
    }
    if (setDiffers.has(order.id)) {
      reasons.push("set_components_differ_in_shade_or_base");
      ids.forEach((id) => flag(id, "set_components_differ_in_shade_or_base"));
    }
    if (order.repeatOfLotId) {
      const prior = priorLots.get(order.repeatOfLotId);
      reasons.push("shade_lot_mismatch_risk");
      if (!prior) reasons.push("prior_lot_unknown");
      else if (
        norm(prior.shadeCode) !== order.shade ||
        norm(prior.fabricBase) !== order.base
      )
        reasons.push("prior_lot_shade_or_base_differs");
      else if (prior.remainingMetres === null)
        reasons.push("prior_lot_remaining_unknown");
      else reasons.push("prior_lot_remaining_short");
    }
    place(order.id, ids.length > 1 ? "split" : "lotted", ids, reasons);
  }
  // A set or a buyer's shade spread over several lots.
  for (const [group, members] of byGroup) {
    for (const key of new Set(members.map((m) => m.key))) {
      const same = members.filter((m) => m.key === key);
      const ids = uniqueSorted(
        same.flatMap((m) => (lotsOf.get(m.id) ?? []).map((l) => lotId.get(l)!)),
      );
      if (ids.length < 2) continue;
      const code: LotFlag = group.startsWith("set\u0000")
        ? "set_split_across_lots"
        : "buyer_split_across_lots";
      ids.forEach((id) => flag(id, code));
      for (const m of same) {
        const p = placements.get(m.id)!;
        const extra =
          code === "buyer_split_across_lots"
            ? [code, "shade_lot_mismatch_risk"]
            : [code];
        place(m.id, p.status, p.lotIds, [...p.reasons, ...extra]);
      }
    }
  }
  for (const lot of output) {
    lot.flags = [...(lotFlags.get(lot.lotId) ?? [])].sort();
    const { fingerprint: _f, revision: _r, ...rest } = lot;
    lot.revision = hash(rest);
  }

  const pieces: PieceTrace[] = [];
  for (const order of [...snapshot.orders].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const placement = placements.get(order.id);
    for (const pieceId of uniqueSorted(
      (order.pieceIds ?? []).map((p) => label(p, 40)),
    )) {
      const ids = placement?.lotIds ?? [];
      const trace: PieceTrace["trace"] =
        !placement || placement.status === "abstained"
          ? "not_lotted"
          : placement.status === "from_prior_lot"
            ? "prior_lot"
            : ids.length === 1
              ? "single_lot"
              : "ambiguous_split";
      pieces.push({
        pieceId,
        orderId: order.id,
        lotId: trace === "single_lot" || trace === "prior_lot" ? ids[0] : null,
        candidateLotIds: trace === "ambiguous_split" ? ids : [],
        trace,
      });
    }
  }

  return {
    agent: "dye-lots",
    version: DYE_LOTS_VERSION,
    businessId: snapshot.businessId,
    lots: output,
    orders: [...placements.values()].sort((a, b) =>
      a.orderId.localeCompare(b.orderId),
    ),
    pieces,
    caveats,
    notice: DYE_LOTS_NOTICE,
    authorizedActions: [],
  };
}
