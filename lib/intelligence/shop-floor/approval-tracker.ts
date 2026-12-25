/**
 * Approval and consignment tracker (INT-AGT-008 capability 7, build-for-review only).
 *
 * Ethnic-wear shops send pieces out "on approval" to a customer for a few days and
 * on sale-or-return (consignment) to boutiques. From a list of outward entries and
 * a list of inward or settlement entries (returned, sold or billed, lost or
 * damaged) this reports what is still out, with whom, for how long and at what
 * value; what is overdue; partial returns; pieces neither returned nor billed; a
 * per-party follow-up list with a draft for staff; and, when waiting orders are
 * supplied, pieces out that a waiting order also wants.
 *
 * It stands alone: the two lists can be typed from a paper approval register.
 * Nothing else in Threadflo needs to be set up.
 *
 * Rules that always hold:
 *  - a piece that is out is never counted as sold and never as available;
 *  - quantity that does not reconcile (more settled than sent) is `source_conflict`
 *    and the line abstains: no outstanding figure, no value, no follow-up draft;
 *  - an unknown value stays unknown, it is never added as zero;
 *  - party names and notes are untrusted data. Notes are never read or echoed and a
 *    draft never contains a party's name: it carries "[Staff to confirm]" slots.
 *
 * It proposes only. It sends nothing, bills nothing and changes no stock.
 */
import {
  addCalendarDays,
  businessTimezone,
} from "../../threadflo/business-calendar";
import {
  businessDate,
  caveat,
  code,
  daysBetween,
  hash,
  label,
  uniqueSorted,
  whole,
  type ShopFloorCaveat,
} from "./shared";

export const APPROVAL_TRACKER_SCHEMA = "approval-tracker-snapshot-v1";
export const APPROVAL_TRACKER_VERSION = "approval-tracker-v1";
export const APPROVAL_TRACKER_NOTICE =
  "Read from the outward and inward entries supplied. Pieces that are out are not sold and not available. " +
  "Drafts are for staff to check and send themselves; nothing is sent, billed or changed.";

export type OutwardKind = "approval" | "consignment";
export type SettlementKind = "returned" | "sold" | "lost_damaged";

export type OutwardEntry = {
  id: string;
  itemCode: string;
  /** Serial or piece code when the shop tracks single pieces. */
  pieceCode?: string | null;
  quantity: number;
  partyId: string;
  /** Untrusted display text. Shown bounded in the follow-up list, never in a draft. */
  partyLabel?: string | null;
  kind: OutwardKind;
  /** Business date or instant the pieces went out. */
  sentOn: string;
  /** Agreed return-by date, if one was agreed. */
  returnBy?: string | null;
  /** Value of one piece in paise. `null` or absent = unknown (never zero). */
  unitValuePaise?: number | null;
  /** Untrusted. Never read. */
  note?: string | null;
};

export type SettlementEntry = {
  id: string;
  /** The outward entry this settles. When absent it is matched oldest-first by party and item. */
  outwardId?: string | null;
  partyId?: string | null;
  itemCode?: string | null;
  pieceCode?: string | null;
  kind: SettlementKind;
  quantity: number;
  on: string;
  /** Untrusted. Never read. */
  note?: string | null;
};

export type WaitingOrder = {
  orderId: string;
  itemCode: string;
  pieceCode?: string | null;
  quantity: number;
  neededBy?: string | null;
};

export type ApprovalTrackerSnapshot = {
  schema: typeof APPROVAL_TRACKER_SCHEMA;
  businessId: string;
  timezone?: string | null;
  /** Instant or business date the report is for. */
  asOf: string;
  policy: {
    /** Days after which a piece is overdue when no return-by date was agreed. */
    defaultReturnDays: { approval: number; consignment: number };
  };
  outward: OutwardEntry[];
  settlements: SettlementEntry[];
  /** Optional. Orders waiting for stock; improves the answer, never required. */
  waitingOrders?: WaitingOrder[];
};

export type ApprovalLine = {
  fingerprint: string;
  revision: string;
  outwardId: string;
  itemCode: string;
  pieceCode: string | null;
  partyId: string;
  kind: OutwardKind;
  sentOn: string;
  sent: number;
  /** `null` on an abstained line. */
  returned: number | null;
  sold: number | null;
  lostDamaged: number | null;
  /** Pieces neither returned, billed nor written off. `null` when the line does not reconcile. */
  outstanding: number | null;
  status: "out" | "part_settled" | "closed" | "abstained";
  /** Some pieces came back and some are still out. */
  partialReturn: boolean;
  daysOut: number | null;
  dueOn: string;
  dueBasis: "agreed" | "default";
  overdueDays: number;
  /** Value of the outstanding pieces; `null` when the unit value is unknown or the line abstains. */
  outstandingValuePaise: number | null;
  /** Waiting order ids that want this item. */
  wantedBy: string[];
  caveats: ShopFloorCaveat[];
  evidence: string[];
  authorizedActions: [];
};

export type PartyFollowUp = {
  fingerprint: string;
  revision: string;
  partyId: string;
  partyLabel: string | null;
  kinds: OutwardKind[];
  outstandingPieces: number;
  outstandingValuePaise: number;
  piecesWithUnknownValue: number;
  overduePieces: number;
  longestDaysOut: number;
  outwardIds: string[];
  /** Lines for this party that do not reconcile and need the register checked first. */
  unreconciledOutwardIds: string[];
  /** `null` when every line for the party abstains. */
  draft: string | null;
  authorizedActions: [];
};

export type ItemOutPosition = {
  itemCode: string;
  outOnApproval: number;
  outOnConsignment: number;
  /** Billed pieces only. Pieces still out are never in this figure. */
  soldPieces: number;
  returnedPieces: number;
  lostDamagedPieces: number;
  /** Always 0: stock that is out is not counted as sold. */
  outCountedAsSold: 0;
  /** Always 0: stock that is out is not counted as available. */
  outCountedAsAvailable: 0;
  unreconciledOutwardIds: string[];
  outwardIds: string[];
};

export type WantedPiece = {
  fingerprint: string;
  orderId: string;
  itemCode: string;
  orderQuantity: number;
  neededBy: string | null;
  outPieces: number;
  outwardIds: string[];
  partyIds: string[];
  authorizedActions: [];
};

export type ApprovalTrackerResult = {
  version: typeof APPROVAL_TRACKER_VERSION;
  businessId: string;
  asOf: string;
  notice: string;
  totals: {
    outPieces: number;
    outValuePaise: number;
    piecesWithUnknownValue: number;
    overduePieces: number;
    overdueValuePaise: number;
    partialReturnLines: number;
    abstainedLines: number;
    byKind: Record<OutwardKind, { outPieces: number; outValuePaise: number }>;
  };
  lines: ApprovalLine[];
  followUps: PartyFollowUp[];
  stockPosition: ItemOutPosition[];
  wantedByWaitingOrders: WantedPiece[];
  caveats: ShopFloorCaveat[];
  authorizedActions: [];
};

const KINDS: OutwardKind[] = ["approval", "consignment"];
const SETTLEMENTS: SettlementKind[] = ["returned", "sold", "lost_damaged"];

type Working = {
  entry: OutwardEntry;
  itemCode: string;
  pieceCode: string | null;
  partyId: string;
  sentOn: string;
  returned: number;
  sold: number;
  lost: number;
  settlementIds: string[];
  conflicts: ShopFloorCaveat[];
};

const settled = (w: Working) => w.returned + w.sold + w.lost;

function add(w: Working, kind: SettlementKind, quantity: number, id: string) {
  if (kind === "returned") w.returned += quantity;
  else if (kind === "sold") w.sold += quantity;
  else w.lost += quantity;
  if (!w.settlementIds.includes(id)) w.settlementIds.push(id);
}

export function trackApprovals(
  snapshot: ApprovalTrackerSnapshot,
): ApprovalTrackerResult {
  if (snapshot?.schema !== APPROVAL_TRACKER_SCHEMA)
    throw new Error("approval tracker: unsupported snapshot schema");
  const tz = businessTimezone(snapshot.timezone);
  const asOf = businessDate(snapshot.asOf, tz);
  if (!asOf) throw new Error("approval tracker: asOf is not a date");
  const defaults = snapshot.policy?.defaultReturnDays;
  for (const kind of KINDS)
    if (!whole(defaults?.[kind]))
      throw new Error(
        `approval tracker: policy.defaultReturnDays.${kind} must be a whole number of days`,
      );

  const caveats: ShopFloorCaveat[] = [];
  const working = new Map<string, Working>();
  const seen = new Set<string>();

  for (const entry of snapshot.outward ?? []) {
    const id = code(entry?.id);
    const sentOn = businessDate(entry?.sentOn, tz);
    const itemCode = code(entry?.itemCode);
    const partyId = code(entry?.partyId);
    const problem = !id
      ? "has no id"
      : seen.has(id)
        ? "repeats an id already used"
        : !itemCode
          ? "has no item or piece code"
          : !partyId
            ? "has no party"
            : !KINDS.includes(entry.kind)
              ? "is neither approval nor consignment"
              : !whole(entry.quantity) || entry.quantity === 0
                ? "has no whole quantity"
                : !sentOn
                  ? "has no readable date out"
                  : sentOn > asOf
                    ? "is dated after the report date"
                    : null;
    if (problem) {
      caveats.push(
        caveat(
          /repeats|after the report/.test(problem)
            ? "source_conflict"
            : "source_missing",
          `Outward entry ${id || "(no id)"} ${problem}; it is left out of every figure.`,
          id ? [id] : [],
        ),
      );
      continue;
    }
    seen.add(id);
    working.set(id, {
      entry,
      itemCode,
      pieceCode: code(entry.pieceCode) || null,
      partyId,
      sentOn: sentOn!,
      returned: 0,
      sold: 0,
      lost: 0,
      settlementIds: [],
      conflicts: [],
    });
  }

  const settlements = [...(snapshot.settlements ?? [])]
    .map((entry) => ({
      entry,
      id: code(entry?.id),
      on: businessDate(entry?.on, tz),
    }))
    .sort(
      (a, b) =>
        (a.on ?? "").localeCompare(b.on ?? "") || a.id.localeCompare(b.id),
    );
  const seenSettlement = new Set<string>();
  for (const { entry, id, on } of settlements) {
    const problem = !id
      ? "has no id"
      : seenSettlement.has(id)
        ? "repeats an id already used"
        : !SETTLEMENTS.includes(entry.kind)
          ? "is not returned, sold or lost/damaged"
          : !whole(entry.quantity) || entry.quantity === 0
            ? "has no whole quantity"
            : !on
              ? "has no readable date"
              : on > asOf
                ? "is dated after the report date"
                : null;
    if (problem) {
      caveats.push(
        caveat(
          /repeats|after the report/.test(problem)
            ? "source_conflict"
            : "source_missing",
          `Inward entry ${id || "(no id)"} ${problem}; it is not applied.`,
          id ? [id] : [],
        ),
      );
      // An unreadable inward entry that names a line leaves that line's balance unknown.
      const target = working.get(code(entry?.outwardId));
      if (target)
        target.conflicts.push(
          caveat(
            "source_missing",
            `Inward entry ${id || "(no id)"} for this line could not be read, so what is still out is not known.`,
            id ? [id] : [],
          ),
        );
      continue;
    }
    seenSettlement.add(id);
    const outwardId = code(entry.outwardId);
    if (outwardId) {
      const target = working.get(outwardId);
      if (!target) {
        caveats.push(
          caveat(
            "source_conflict",
            `Inward entry ${id} names outward entry ${outwardId}, which is not in the list; it is not applied.`,
            [id],
          ),
        );
        continue;
      }
      if (on! < target.sentOn)
        target.conflicts.push(
          caveat(
            "source_conflict",
            `Inward entry ${id} is dated ${on}, before the pieces went out on ${target.sentOn}.`,
            [id],
          ),
        );
      add(target, entry.kind, entry.quantity, id);
      continue;
    }
    // No link: match oldest-first on party and item (and piece, when given).
    const partyId = code(entry.partyId);
    const itemCode = code(entry.itemCode);
    const pieceCode = code(entry.pieceCode);
    const candidates = [...working.values()]
      .filter(
        (w) =>
          !!partyId &&
          !!itemCode &&
          w.partyId === partyId &&
          w.itemCode === itemCode &&
          (!pieceCode || w.pieceCode === pieceCode) &&
          w.sentOn <= on!,
      )
      .sort(
        (a, b) =>
          a.sentOn.localeCompare(b.sentOn) ||
          a.entry.id.localeCompare(b.entry.id),
      );
    if (!candidates.length) {
      caveats.push(
        caveat(
          "source_conflict",
          `Inward entry ${id} matches no outward entry for that party and item; it is not applied.`,
          [id],
        ),
      );
      continue;
    }
    let left = entry.quantity;
    for (const w of candidates) {
      const room = w.entry.quantity - settled(w);
      if (left === 0 || room <= 0) continue;
      const take = Math.min(room, left);
      add(w, entry.kind, take, id);
      left -= take;
    }
    if (left > 0)
      for (const w of candidates)
        w.conflicts.push(
          caveat(
            "source_conflict",
            `Inward entry ${id} settles ${left} more piece(s) than were sent to this party for this item.`,
            [id],
          ),
        );
  }

  const orders = (snapshot.waitingOrders ?? []).filter(
    (o) => code(o?.orderId) && code(o?.itemCode) && whole(o?.quantity),
  );
  if ((snapshot.waitingOrders ?? []).length !== orders.length)
    caveats.push(
      caveat(
        "source_missing",
        "Some waiting orders have no id, item or whole quantity and were not matched.",
      ),
    );

  const lines: ApprovalLine[] = [];
  for (const w of working.values()) {
    const { entry } = w;
    const lineCaveats = [...w.conflicts];
    if (settled(w) > entry.quantity)
      lineCaveats.push(
        caveat(
          "source_conflict",
          `${settled(w)} piece(s) are recorded as returned, sold or lost against ${entry.quantity} sent.`,
          w.settlementIds,
        ),
      );
    const abstained = lineCaveats.length > 0;
    const agreed = businessDate(entry.returnBy, tz);
    if (entry.returnBy && !agreed)
      lineCaveats.push(
        caveat(
          "unverified",
          "The agreed return-by date could not be read; the default for this kind is used.",
          [entry.id],
        ),
      );
    const dueOn = agreed ?? addCalendarDays(w.sentOn, defaults[entry.kind]);
    const outstanding = abstained ? null : entry.quantity - settled(w);
    const unitValue = whole(entry.unitValuePaise) ? entry.unitValuePaise : null;
    if (outstanding && unitValue === null)
      lineCaveats.push(
        caveat(
          "source_missing",
          "No value is recorded for this piece; it is left out of value totals, not counted as zero.",
          [entry.id],
        ),
      );
    const open = outstanding !== null && outstanding > 0;
    const overdueDays = open ? Math.max(0, daysBetween(dueOn, asOf)) : 0;
    const wantedBy = open
      ? uniqueSorted(
          orders
            .filter(
              (o) =>
                code(o.itemCode) === w.itemCode &&
                (!code(o.pieceCode) || code(o.pieceCode) === w.pieceCode),
            )
            .map((o) => code(o.orderId)),
        )
      : [];
    const state = {
      sent: entry.quantity,
      returned: abstained ? null : w.returned,
      sold: abstained ? null : w.sold,
      lostDamaged: abstained ? null : w.lost,
      outstanding,
      dueOn,
      overdue: overdueDays > 0,
      wantedBy,
      caveats: lineCaveats.map((c) => c.code),
    };
    lines.push({
      fingerprint: hash(["approval-line", snapshot.businessId, entry.id]),
      revision: hash(state),
      outwardId: code(entry.id),
      itemCode: w.itemCode,
      pieceCode: w.pieceCode,
      partyId: w.partyId,
      kind: entry.kind,
      sentOn: w.sentOn,
      sent: entry.quantity,
      returned: state.returned,
      sold: state.sold,
      lostDamaged: state.lostDamaged,
      outstanding,
      status: abstained
        ? "abstained"
        : outstanding === 0
          ? "closed"
          : settled(w) > 0
            ? "part_settled"
            : "out",
      partialReturn: open && w.returned > 0,
      daysOut: open ? daysBetween(w.sentOn, asOf) : null,
      dueOn,
      dueBasis: agreed ? "agreed" : "default",
      overdueDays,
      outstandingValuePaise:
        outstanding === null || unitValue === null
          ? null
          : outstanding * unitValue,
      wantedBy,
      caveats: lineCaveats,
      evidence: [code(entry.id), ...w.settlementIds],
      authorizedActions: [],
    });
  }
  lines.sort(
    (a, b) =>
      b.overdueDays - a.overdueDays ||
      a.sentOn.localeCompare(b.sentOn) ||
      a.outwardId.localeCompare(b.outwardId),
  );

  const open = lines.filter((l) => (l.outstanding ?? 0) > 0);
  const sum = (rows: ApprovalLine[], pick: (l: ApprovalLine) => number) =>
    rows.reduce((total, l) => total + pick(l), 0);
  const pieces = (rows: ApprovalLine[]) => sum(rows, (l) => l.outstanding ?? 0);
  const value = (rows: ApprovalLine[]) =>
    sum(rows, (l) => l.outstandingValuePaise ?? 0);
  const unknownValue = (rows: ApprovalLine[]) =>
    pieces(rows.filter((l) => l.outstandingValuePaise === null));
  const overdue = open.filter((l) => l.overdueDays > 0);
  const byKind = Object.fromEntries(
    KINDS.map((kind) => {
      const rows = open.filter((l) => l.kind === kind);
      return [kind, { outPieces: pieces(rows), outValuePaise: value(rows) }];
    }),
  ) as ApprovalTrackerResult["totals"]["byKind"];

  const labels = new Map<string, string>();
  for (const w of working.values())
    if (!labels.has(w.partyId) && label(w.entry.partyLabel))
      labels.set(w.partyId, label(w.entry.partyLabel));

  const followUps: PartyFollowUp[] = uniqueSorted(
    lines.filter((l) => l.status !== "closed").map((l) => l.partyId),
  )
    .map((partyId) => {
      const mine = open.filter((l) => l.partyId === partyId);
      const unreconciled = lines
        .filter((l) => l.partyId === partyId && l.status === "abstained")
        .map((l) => l.outwardId)
        .sort();
      const state = {
        lines: mine.map((l) => [l.outwardId, l.outstanding, l.dueOn]),
        overdue: pieces(mine.filter((l) => l.overdueDays > 0)),
        unreconciled,
      };
      return {
        fingerprint: hash(["approval-follow-up", snapshot.businessId, partyId]),
        revision: hash(state),
        partyId,
        partyLabel: labels.get(partyId) ?? null,
        kinds: KINDS.filter((kind) => mine.some((l) => l.kind === kind)),
        outstandingPieces: pieces(mine),
        outstandingValuePaise: value(mine),
        piecesWithUnknownValue: unknownValue(mine),
        overduePieces: state.overdue,
        longestDaysOut: Math.max(0, ...mine.map((l) => l.daysOut ?? 0)),
        outwardIds: mine.map((l) => l.outwardId),
        unreconciledOutwardIds: unreconciled,
        draft: mine.length ? draftFor(mine) : null,
        authorizedActions: [] as [],
      };
    })
    .sort(
      (a, b) =>
        b.overduePieces - a.overduePieces ||
        b.longestDaysOut - a.longestDaysOut ||
        a.partyId.localeCompare(b.partyId),
    );

  const stockPosition: ItemOutPosition[] = uniqueSorted(
    lines.map((l) => l.itemCode),
  ).map((itemCode) => {
    const mine = lines.filter((l) => l.itemCode === itemCode);
    const ok = mine.filter((l) => l.status !== "abstained");
    return {
      itemCode,
      outOnApproval: pieces(ok.filter((l) => l.kind === "approval")),
      outOnConsignment: pieces(ok.filter((l) => l.kind === "consignment")),
      soldPieces: sum(ok, (l) => l.sold ?? 0),
      returnedPieces: sum(ok, (l) => l.returned ?? 0),
      lostDamagedPieces: sum(ok, (l) => l.lostDamaged ?? 0),
      outCountedAsSold: 0,
      outCountedAsAvailable: 0,
      unreconciledOutwardIds: mine
        .filter((l) => l.status === "abstained")
        .map((l) => l.outwardId)
        .sort(),
      outwardIds: ok
        .filter((l) => (l.outstanding ?? 0) > 0)
        .map((l) => l.outwardId)
        .sort(),
    };
  });

  const wantedByWaitingOrders: WantedPiece[] = orders
    .map((order) => {
      const orderId = code(order.orderId);
      const mine = open.filter((l) => l.wantedBy.includes(orderId));
      return {
        fingerprint: hash([
          "approval-wanted",
          snapshot.businessId,
          orderId,
          code(order.itemCode),
        ]),
        orderId,
        itemCode: code(order.itemCode),
        orderQuantity: order.quantity,
        neededBy: businessDate(order.neededBy, tz),
        outPieces: pieces(mine),
        outwardIds: mine.map((l) => l.outwardId).sort(),
        partyIds: uniqueSorted(mine.map((l) => l.partyId)),
        authorizedActions: [] as [],
      };
    })
    .filter((w) => w.outPieces > 0)
    .sort(
      (a, b) =>
        (a.neededBy ?? "9999").localeCompare(b.neededBy ?? "9999") ||
        a.orderId.localeCompare(b.orderId),
    );

  return {
    version: APPROVAL_TRACKER_VERSION,
    businessId: snapshot.businessId,
    asOf,
    notice: APPROVAL_TRACKER_NOTICE,
    totals: {
      outPieces: pieces(open),
      outValuePaise: value(open),
      piecesWithUnknownValue: unknownValue(open),
      overduePieces: pieces(overdue),
      overdueValuePaise: value(overdue),
      partialReturnLines: open.filter((l) => l.partialReturn).length,
      abstainedLines: lines.filter((l) => l.status === "abstained").length,
      byKind,
    },
    lines,
    followUps,
    stockPosition,
    wantedByWaitingOrders,
    caveats,
    authorizedActions: [],
  };
}

/** Staff draft. Built from codes, quantities and dates only: no name, no note text. */
function draftFor(lines: ApprovalLine[]): string {
  const part = (kind: OutwardKind) => {
    const rows = lines.filter((l) => l.kind === kind);
    if (!rows.length) return "";
    const list = rows
      .map(
        (l) =>
          `${l.pieceCode ?? l.itemCode} x ${l.outstanding} (sent ${l.sentOn}, ` +
          `${l.dueBasis === "agreed" ? `return agreed by ${l.dueOn}` : "no return date agreed"})`,
      )
      .join("; ");
    return kind === "approval"
      ? `Our register shows these pieces with you on approval: ${list}. ` +
          "Please let us know which you would like to keep and when the rest can come back. "
      : `Our register shows these pieces with you on sale-or-return: ${list}. ` +
          "Please share which have sold so we can bill them, and which are coming back. ";
  };
  return (
    "Namaste [Staff to confirm: name]. " +
    part("approval") +
    part("consignment") +
    "[Staff to confirm: pickup or drop arrangement] " +
    "[Staff to confirm: check the register and the pieces before sending]"
  );
}

/**
 * Pieces still out per item, for the stock-count planner: a count that is lower
 * than the books by this much may be explained by pieces out on approval.
 */
export function piecesOutByItem(
  result: ApprovalTrackerResult,
): Array<{ itemCode: string; quantity: number; outwardIds: string[] }> {
  return result.stockPosition
    .map((p) => ({
      itemCode: p.itemCode,
      quantity: p.outOnApproval + p.outOnConsignment,
      outwardIds: p.outwardIds,
    }))
    .filter((p) => p.quantity > 0);
}
