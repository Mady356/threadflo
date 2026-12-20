/**
 * Fabric yield (INT-AGT-008 capability 6, build-for-review only).
 *
 * Given fabric on hand and each design's recorded consumption per piece by size,
 * says how many more pieces of each design and size the fabric allows. When
 * designs draw on the same fabric, it shows the competing claims and the trade-off
 * between them; it never chooses the mix. Pure and deterministic: no I/O, no writes.
 *
 * Adapter contract (proposed): `fabrics[]` is a projection of fabric item-master
 * rows (`item_master.fabric`, `current_stock_quantity` in metres) less metres already
 * issued to open jobs (`Job.inputs[].quantity − used − unused − scrap − loss`).
 * Width and consumption are NOT recorded in Threadflo today; they are proposed
 * merchant-entered fields.
 */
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

export const FABRIC_YIELD_SCHEMA = "fabric-yield-snapshot-v1";
export const FABRIC_YIELD_VERSION = "fabric-yield-v1";
export const FABRIC_YIELD_NOTICE =
  "Pieces the recorded fabric allows, from the merchant's stated consumption. Where designs share a fabric, " +
  "the trade-off is shown and the merchant chooses the mix. Nothing is cut, issued or reserved.";

export type FabricStock = {
  /** Item-master id of the fabric. */
  id: string;
  name: string;
  /** Metres on hand. `null` = not supplied (unknown), never zero. */
  metresOnHand: number | null;
  /** Metres already issued or reserved for open work. Omit for none recorded; `null` = unknown. */
  committedMetres?: number | null;
  /** Usable width in inches. `null` = unknown. */
  widthInches: number | null;
  sourceIds?: string[];
};

export type Consumption = {
  id: string;
  designId: string;
  designName?: string;
  size: string;
  fabricId: string;
  /** Metres of this fabric per finished piece, as stated by the merchant. `null` = not recorded. */
  metresPerPiece: number | null;
  /** The fabric width this consumption was measured for. Must match the stock width. */
  forWidthInches: number | null;
};

export type FabricYieldSnapshot = {
  schema: typeof FABRIC_YIELD_SCHEMA;
  businessId: string;
  asOf: string;
  policy: {
    /** Cutting wastage in percent, stated by the merchant (0 to 50). `null` = not stated; yields are before wastage. */
    wastagePct: number | null;
  };
  fabrics: FabricStock[];
  consumption: Consumption[];
  /** Optional merchant-stated mixes to check against the fabric, e.g. "20 M and 10 L of D-101". */
  mixes?: Array<{
    id: string;
    lines: Array<{ designId: string; size: string; pieces: number }>;
  }>;
};

export type YieldReason =
  | "consumption_missing"
  | "fabric_unknown"
  | "stock_unknown"
  | "committed_unknown"
  | "width_unknown"
  | "width_mismatch"
  | "invalid_consumption"
  | "duplicate_consumption";

export type YieldRow = {
  fingerprint: string;
  revision: string;
  designId: string;
  designName: string;
  size: string;
  status: "computed" | "abstained";
  /** Pieces possible if this design-size had every fabric it needs to itself. */
  piecesIfAlone: number | null;
  limitingFabricId: string | null;
  perFabric: Array<{
    fabricId: string;
    metresPerPiece: number | null;
    usableMetres: number | null;
    piecesIfAlone: number | null;
  }>;
  /** Fabrics this design-size shares with another design-size. */
  sharedFabricIds: string[];
  reasons: YieldReason[];
  authorizedActions: [];
};

export type Contention = {
  fingerprint: string;
  fabricId: string;
  fabricName: string;
  usableMetres: number;
  claimants: Array<{
    designId: string;
    size: string;
    metresPerPiece: number;
    piecesIfAlone: number;
  }>;
  /** "1 piece of A uses the fabric of N pieces of B", for every ordered pair. */
  tradeOffs: Array<{
    give: { designId: string; size: string };
    forgo: { designId: string; size: string };
    piecesForgone: number;
    text: string;
  }>;
  decision: "merchant";
  authorizedActions: [];
};

export type MixCheck = {
  mixId: string;
  feasible: boolean | null;
  fabrics: Array<{
    fabricId: string;
    neededMetres: number;
    usableMetres: number | null;
    shortMetres: number | null;
  }>;
  reasons: string[];
};

export type FabricYieldOutput = {
  agent: "fabric-yield";
  version: typeof FABRIC_YIELD_VERSION;
  businessId: string;
  wastagePct: number | null;
  rows: YieldRow[];
  contention: Contention[];
  mixes: MixCheck[];
  caveats: PlannerCaveat[];
  notice: string;
  authorizedActions: [];
};

const MAX_WASTAGE = 50;

export function planFabricYield(
  snapshot: FabricYieldSnapshot,
): FabricYieldOutput {
  const caveats: PlannerCaveat[] = [];
  const wastage = snapshot.policy?.wastagePct;
  let wastageBasis: number | null = null; // basis points kept after wastage, out of 10 000
  if (wastage === null || wastage === undefined) {
    caveats.push({
      code: "wastage_not_stated",
      detail:
        "No wastage % was stated, so every figure is before cutting wastage.",
      evidence: [],
    });
  } else if (amount(wastage) && wastage <= MAX_WASTAGE) {
    wastageBasis = 10_000 - Math.round(wastage * 100);
  } else {
    caveats.push({
      code: "invalid_wastage",
      detail: "Wastage % must be from 0 to 50; figures are before wastage.",
      evidence: [],
    });
  }

  // Usable millimetres-of-metre (thousandths) per fabric, or a reason it is unknown.
  type Usable = {
    fabric: FabricStock;
    usableMilli: number | null;
    reason: YieldReason | null;
  };
  const fabrics = new Map<string, Usable>();
  const duplicateFabrics = new Set<string>();
  for (const fabric of snapshot.fabrics) {
    if (fabrics.has(fabric.id)) duplicateFabrics.add(fabric.id);
    let usableMilli: number | null = null;
    let reason: YieldReason | null = null;
    if (!amount(fabric.metresOnHand)) reason = "stock_unknown";
    else if (fabric.committedMetres === null) reason = "committed_unknown";
    else if (
      fabric.committedMetres !== undefined &&
      !amount(fabric.committedMetres)
    )
      reason = "committed_unknown";
    else {
      const free = Math.max(
        0,
        toMilli(fabric.metresOnHand) - toMilli(fabric.committedMetres ?? 0),
      );
      usableMilli =
        wastageBasis === null
          ? free
          : Math.floor((free * wastageBasis) / 10_000);
    }
    fabrics.set(fabric.id, { fabric, usableMilli, reason });
  }
  for (const id of duplicateFabrics) {
    fabrics.set(id, {
      fabric: fabrics.get(id)!.fabric,
      usableMilli: null,
      reason: "stock_unknown",
    });
    caveats.push({
      code: "duplicate_fabric",
      detail: "A fabric is recorded twice; neither row is used.",
      evidence: [id],
    });
  }

  // Group consumption by design and size.
  const groups = new Map<string, Consumption[]>();
  for (const line of snapshot.consumption) {
    const key = `${label(line.designId)}\u0000${norm(line.size)}`;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }

  const claimsByFabric = new Map<
    string,
    Array<{
      designId: string;
      size: string;
      perMilli: number;
      alone: number;
    }>
  >();
  const rows: YieldRow[] = [];
  for (const lines of [...groups.values()].sort(
    (a, b) =>
      a[0].designId.localeCompare(b[0].designId) ||
      norm(a[0].size).localeCompare(norm(b[0].size)),
  )) {
    const designId = label(lines[0].designId);
    const size = label(lines[0].size, 20);
    const reasons = new Set<YieldReason>();
    const seenFabric = new Set<string>();
    const perFabric: YieldRow["perFabric"] = [];
    for (const line of [...lines].sort((a, b) =>
      a.fabricId.localeCompare(b.fabricId),
    )) {
      if (seenFabric.has(line.fabricId)) {
        reasons.add("duplicate_consumption");
        continue;
      }
      seenFabric.add(line.fabricId);
      const stock = fabrics.get(line.fabricId);
      const entry = {
        fabricId: line.fabricId,
        metresPerPiece: amount(line.metresPerPiece)
          ? line.metresPerPiece
          : null,
        usableMetres:
          stock?.usableMilli == null ? null : fromMilli(stock.usableMilli),
        piecesIfAlone: null as number | null,
      };
      perFabric.push(entry);
      if (line.metresPerPiece === null || line.metresPerPiece === undefined) {
        reasons.add("consumption_missing");
        continue;
      }
      if (!amount(line.metresPerPiece) || toMilli(line.metresPerPiece) <= 0) {
        reasons.add("invalid_consumption");
        continue;
      }
      if (!stock) {
        reasons.add("fabric_unknown");
        continue;
      }
      if (stock.reason) {
        reasons.add(stock.reason);
        continue;
      }
      if (!amount(stock.fabric.widthInches) || !amount(line.forWidthInches)) {
        reasons.add("width_unknown");
        continue;
      }
      if (stock.fabric.widthInches !== line.forWidthInches) {
        // Consumption depends on the lay plan; it is never rescaled by width.
        reasons.add("width_mismatch");
        continue;
      }
      const perMilli = toMilli(line.metresPerPiece);
      entry.piecesIfAlone = Math.floor(stock.usableMilli! / perMilli);
    }
    const computed = reasons.size === 0 && perFabric.length > 0;
    let piecesIfAlone: number | null = null;
    let limitingFabricId: string | null = null;
    if (computed) {
      for (const entry of perFabric) {
        if (piecesIfAlone === null || entry.piecesIfAlone! < piecesIfAlone) {
          piecesIfAlone = entry.piecesIfAlone!;
          limitingFabricId = entry.fabricId;
        }
      }
      for (const entry of perFabric)
        claimsByFabric.set(entry.fabricId, [
          ...(claimsByFabric.get(entry.fabricId) ?? []),
          {
            designId,
            size,
            perMilli: toMilli(entry.metresPerPiece!),
            alone: entry.piecesIfAlone!,
          },
        ]);
    }
    const body = {
      designId,
      designName: label(lines[0].designName ?? designId),
      size,
      status: computed ? ("computed" as const) : ("abstained" as const),
      piecesIfAlone,
      limitingFabricId,
      perFabric,
      sharedFabricIds: [] as string[],
      reasons: [...reasons].sort(),
    };
    rows.push({
      fingerprint: hash(["fabric-yield", snapshot.businessId, designId, size]),
      revision: "",
      ...body,
      authorizedActions: [],
    });
  }

  const contention: Contention[] = [];
  for (const [fabricId, claims] of [...claimsByFabric.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (claims.length < 2) continue;
    const stock = fabrics.get(fabricId)!;
    const tradeOffs: Contention["tradeOffs"] = [];
    for (const give of claims)
      for (const forgo of claims) {
        if (give === forgo) continue;
        const piecesForgone =
          Math.round((give.perMilli / forgo.perMilli) * 100) / 100;
        tradeOffs.push({
          give: { designId: give.designId, size: give.size },
          forgo: { designId: forgo.designId, size: forgo.size },
          piecesForgone,
          text: `1 piece of ${give.designId} (${give.size}) uses ${fromMilli(give.perMilli)} m, the fabric for ${piecesForgone} pieces of ${forgo.designId} (${forgo.size}).`,
        });
      }
    contention.push({
      fingerprint: hash(["fabric-contention", snapshot.businessId, fabricId]),
      fabricId,
      fabricName: label(stock.fabric.name),
      usableMetres: fromMilli(stock.usableMilli!),
      claimants: claims.map((c) => ({
        designId: c.designId,
        size: c.size,
        metresPerPiece: fromMilli(c.perMilli),
        piecesIfAlone: c.alone,
      })),
      tradeOffs,
      decision: "merchant",
      authorizedActions: [],
    });
    for (const row of rows)
      if (
        claims.some((c) => c.designId === row.designId && c.size === row.size)
      )
        row.sharedFabricIds.push(fabricId);
  }
  for (const row of rows) {
    row.sharedFabricIds = uniqueSorted(row.sharedFabricIds);
    const { fingerprint: _f, revision: _r, ...rest } = row;
    row.revision = hash([rest, wastageBasis]);
  }

  // Merchant-stated mixes: check, never choose.
  const consumptionOf = (designId: string, size: string) =>
    groups.get(`${label(designId)}\u0000${norm(size)}`) ?? [];
  const mixes: MixCheck[] = (snapshot.mixes ?? []).map((mix) => {
    const need = new Map<string, number>();
    const reasons = new Set<string>();
    for (const line of mix.lines) {
      if (!Number.isSafeInteger(line.pieces) || line.pieces < 0) {
        reasons.add("invalid_pieces");
        continue;
      }
      const row = rows.find(
        (r) =>
          r.designId === label(line.designId) &&
          norm(r.size) === norm(line.size),
      );
      if (!row || row.status !== "computed") {
        reasons.add(
          `not_computable:${label(line.designId)}/${label(line.size, 20)}`,
        );
        continue;
      }
      for (const c of consumptionOf(line.designId, line.size))
        need.set(
          c.fabricId,
          (need.get(c.fabricId) ?? 0) +
            toMilli(c.metresPerPiece!) * line.pieces,
        );
    }
    const fabricRows = [...need.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([fabricId, neededMilli]) => {
        const usable = fabrics.get(fabricId)?.usableMilli ?? null;
        return {
          fabricId,
          neededMetres: fromMilli(neededMilli),
          usableMetres: usable === null ? null : fromMilli(usable),
          shortMetres:
            usable === null
              ? null
              : fromMilli(Math.max(0, neededMilli - usable)),
        };
      });
    const feasible = reasons.size
      ? null
      : fabricRows.every((f) => f.shortMetres === 0);
    return {
      mixId: label(mix.id),
      feasible,
      fabrics: fabricRows,
      reasons: [...reasons].sort(),
    };
  });

  return {
    agent: "fabric-yield",
    version: FABRIC_YIELD_VERSION,
    businessId: snapshot.businessId,
    wastagePct: wastageBasis === null ? null : (wastage as number),
    rows,
    contention,
    mixes,
    caveats,
    notice: FABRIC_YIELD_NOTICE,
    authorizedActions: [],
  };
}
