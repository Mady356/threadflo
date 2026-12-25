/**
 * "Where is my money?" A position statement built only from what the caller
 * passes in. Every bucket is optional, so one export or one typed list is
 * enough to get a useful answer, and the statement says which buckets are
 * missing.
 *
 * It is not an earnings figure. `finance.profit` and `supplier.balances` are
 * disabled in the capability registry, so this engine allocates no cost,
 * derives no balance and nets nothing: it adds up amounts the caller recorded.
 * A piece with no recorded cost is counted and listed, never valued.
 *
 * Pure and deterministic. It reads a snapshot and proposes nothing.
 */
import {
  cleanText,
  compareText,
  daysBetween,
  formatPaise,
  hash,
  isoDay,
  looksLikeInstruction,
  paise,
  uniqueSorted,
} from "./shared";

export const MONEY_POSITION_VERSION = "money-position-v1" as const;

/** This agent's choices. None is calibrated on real data. */
export const MONEY_POSITION_DEFAULTS = {
  /** A bucket older than this, against the statement date, is `source_stale`. */
  freshnessDays: 7,
  /** Upper edges of the age bands, in days. The last band is open-ended. */
  ageBandsDays: [30, 90, 180],
  /** Upper edges of the "due in" bands for payables, in days. */
  dueBandsDays: [7, 30],
  /** How many oldest and largest items each bucket shows. */
  topItems: 3,
  /** How many ids of pieces with no recorded cost are listed per bucket. */
  maxUnknownListed: 25,
} as const;

export type MoneyPositionConfig = {
  freshnessDays: number;
  ageBandsDays: readonly number[];
  dueBandsDays: readonly number[];
  topItems: number;
  maxUnknownListed: number;
};

export const BUCKET_KEYS = [
  "stock_on_hand",
  "with_karigars",
  "out_on_approval",
  "receivables",
  "cod_not_remitted",
  "advances_paid",
  "payables",
  "customer_advances",
] as const;
export type BucketKey = (typeof BUCKET_KEYS)[number];

type Side = "held" | "against";
type Basis =
  | "recorded_cost"
  | "amount_due_from_buyers"
  | "cod_collected_by_courier"
  | "amount_paid_in_advance"
  | "amount_due_to_suppliers"
  | "amount_received_in_advance";

const BUCKETS: Record<
  BucketKey,
  { side: Side; basis: Basis; label: string; hindi: string }
> = {
  stock_on_hand: {
    side: "held",
    basis: "recorded_cost",
    label: "Stock on hand, at recorded cost",
    hindi: "दुकान में माल",
  },
  with_karigars: {
    side: "held",
    basis: "recorded_cost",
    label: "Material and pieces with karigars, at recorded cost",
    hindi: "कारीगरों के पास माल",
  },
  out_on_approval: {
    side: "held",
    basis: "recorded_cost",
    label: "Pieces out on approval or consignment, at recorded cost",
    hindi: "अप्रूवल पर गया माल",
  },
  receivables: {
    side: "held",
    basis: "amount_due_from_buyers",
    label: "Due from buyers",
    hindi: "उधारी (लेना है)",
  },
  cod_not_remitted: {
    side: "held",
    basis: "cod_collected_by_courier",
    label: "COD delivered, not yet remitted",
    hindi: "COD (कूरियर के पास)",
  },
  advances_paid: {
    side: "held",
    basis: "amount_paid_in_advance",
    label: "Advances paid to suppliers and karigars",
    hindi: "दिया हुआ एडवांस",
  },
  payables: {
    side: "against",
    basis: "amount_due_to_suppliers",
    label: "Due to suppliers",
    hindi: "सप्लायर को देना है",
  },
  customer_advances: {
    side: "against",
    basis: "amount_received_in_advance",
    label: "Customer advances held",
    hindi: "ग्राहकों का एडवांस",
  },
};

export type SourceKind = "file" | "photo" | "typed" | "export" | "threadflo";
const SOURCE_KINDS: readonly string[] = [
  "file",
  "photo",
  "typed",
  "export",
  "threadflo",
];

export type BucketInput<Row> = {
  /** The day the figures were true, as written on the export or by staff. */
  asOf: string;
  source: { kind: SourceKind; label?: string };
  rows: Row[];
};

export type StockRow = {
  id: string;
  quantity: number;
  /** null when no cost was recorded. It is then counted, never valued. */
  unitCostPaise: number | null;
  receivedOn?: string | null;
};
export type KarigarRow = {
  id: string;
  karigarId: string;
  givenQuantity: number;
  /** null when what came back was not recorded. */
  returnedQuantity: number | null;
  unitCostPaise: number | null;
  givenOn?: string | null;
};
export type OutRow = {
  id: string;
  partyId: string;
  kind: "approval" | "consignment";
  quantity: number;
  unitCostPaise: number | null;
  tagPricePaise?: number | null;
  sentOn?: string | null;
};
export type ReceivableRow = {
  id: string;
  buyerId: string;
  amountPaise: number | null;
  invoicedOn?: string | null;
};
export type CodRow = {
  id: string;
  courierId?: string | null;
  /** Either one amount, or a low and a high when deductions are not known. */
  amountPaise?: number | null;
  lowPaise?: number | null;
  highPaise?: number | null;
  deliveredOn?: string | null;
};
export type AdvancePaidRow = {
  id: string;
  partyId: string;
  partyKind: "supplier" | "karigar";
  amountPaise: number | null;
  paidOn?: string | null;
};
export type PayableRow = {
  id: string;
  supplierId: string;
  amountPaise: number | null;
  dueOn?: string | null;
};
export type CustomerAdvanceRow = {
  id: string;
  customerId: string;
  amountPaise: number | null;
  receivedOn?: string | null;
};

export type MoneyPositionInput = {
  /** Statement date (YYYY-MM-DD). The engine never reads the clock. */
  asOf: string;
  /** An opaque id for the shop or branch. Only its hash leaves the engine. */
  scope: string;
  config?: Partial<MoneyPositionConfig>;
  /**
   * True only when the caller knows the stock list leaves out pieces that are
   * with karigars or out on approval. Without it those buckets may count the
   * same piece twice, so they are not added together.
   */
  stockExcludesPiecesOutside?: boolean;
  hindiHeadings?: boolean;
  stock?: BucketInput<StockRow>;
  withKarigars?: BucketInput<KarigarRow>;
  outOnApproval?: BucketInput<OutRow>;
  receivables?: BucketInput<ReceivableRow>;
  codNotRemitted?: BucketInput<CodRow>;
  advancesPaid?: BucketInput<AdvancePaidRow>;
  payables?: BucketInput<PayableRow>;
  customerAdvances?: BucketInput<CustomerAdvanceRow>;
  /** An earlier statement from this engine, to show what changed. */
  previous?: unknown;
};

export type PositionItem = {
  id: string;
  partyId: string | null;
  /** null when the amount is not known. For a COD range this is the low end. */
  amountPaise: number | null;
  highPaise: number | null;
  date: string | null;
  ageDays: number | null;
};

export type PositionBand = {
  band: string;
  count: number;
  amountPaise: number;
  highPaise: number;
};

export type PositionBucket = {
  key: BucketKey;
  side: Side;
  label: string;
  basis: Basis;
  status: "reported" | "not_supplied";
  /** One figure, or null when not supplied or when only a range is known. */
  amountPaise: number | null;
  rangePaise: { low: number; high: number } | null;
  /** True when some rows had no usable amount, so the figure is a floor. */
  atLeast: boolean;
  alternative: {
    basis: "tag_price";
    amountPaise: number;
    itemsPriced: number;
    itemsNotPriced: number;
  } | null;
  asOf: string | null;
  ageDays: number | null;
  stale: boolean;
  source: { kind: SourceKind | "unknown"; label: string | null } | null;
  itemCount: number;
  bandBasis: "age" | "due" | null;
  bands: PositionBand[];
  groups: { group: string; count: number; amountPaise: number }[];
  oldest: PositionItem[];
  largest: PositionItem[];
  /** Rows counted but not valued: no recorded cost or no recorded amount. */
  unknown: {
    count: number;
    quantity: number;
    ids: string[];
    truncated: boolean;
  };
  /** Count of row problems found (a kept row can have one). */
  rowIssues: number;
  caveats: string[];
};

export type PositionChange = {
  key: BucketKey;
  change:
    | "changed"
    | "unchanged"
    | "newly_supplied"
    | "no_longer_supplied"
    | "not_comparable";
  previousPaise: number | null;
  currentPaise: number | null;
  deltaPaise: number | null;
  previousAsOf: string | null;
  currentAsOf: string | null;
  itemCountDelta: number | null;
  note: string | null;
};

export type MoneyPositionStatement = {
  version: typeof MONEY_POSITION_VERSION;
  kind: "position_statement";
  fingerprint: string;
  revision: string;
  asOf: string | null;
  status: "reported" | "nothing_supplied" | "cannot_state";
  buckets: PositionBucket[];
  bucketsReported: BucketKey[];
  bucketsMissing: BucketKey[];
  combined: {
    status: "added" | "not_added";
    reasons: string[];
    label: string;
    held: { lowPaise: number; highPaise: number; atLeast: boolean } | null;
    against: { lowPaise: number; highPaise: number; atLeast: boolean } | null;
    bucketsIncluded: BucketKey[];
  };
  changes: PositionChange[] | null;
  caveats: string[];
  config: MoneyPositionConfig;
  text: string;
  authorizedActions: [];
};

type Norm = {
  id: string;
  partyId: string | null;
  low: number | null;
  high: number | null;
  alt: number | null;
  date: string | null;
  quantity: number;
  group: string | null;
};
type Reject = (reason: string) => void;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const quantityOf = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;

/** quantity × unit cost in paise, exact to a thousandth of a unit. */
function valueOf(quantity: number, unit: number | null): number | null {
  if (unit === null) return null;
  const value = Math.round((Math.round(quantity * 1000) * unit) / 1000);
  return Number.isSafeInteger(value) ? value : null;
}

function steps(edges: readonly number[], fallback: readonly number[]) {
  const valid =
    Array.isArray(edges) &&
    edges.length > 0 &&
    edges.every(
      (edge, index) =>
        Number.isInteger(edge) &&
        edge > 0 &&
        (!index || edge > edges[index - 1]),
    );
  return valid ? edges : fallback;
}

function configOf(input: Partial<MoneyPositionConfig> | undefined) {
  const d = MONEY_POSITION_DEFAULTS;
  const whole = (value: unknown, fallback: number, min: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= min
      ? value
      : fallback;
  return {
    freshnessDays: whole(input?.freshnessDays, d.freshnessDays, 0),
    ageBandsDays: [...steps(input?.ageBandsDays ?? [], d.ageBandsDays)],
    dueBandsDays: [...steps(input?.dueBandsDays ?? [], d.dueBandsDays)],
    topItems: whole(input?.topItems, d.topItems, 1),
    maxUnknownListed: whole(input?.maxUnknownListed, d.maxUnknownListed, 0),
  } satisfies MoneyPositionConfig;
}

function ageBand(age: number | null, edges: readonly number[]) {
  if (age === null) return "age_unknown";
  let from = 0;
  for (const edge of edges) {
    if (age <= edge) return `${from}-${edge}_days`;
    from = edge + 1;
  }
  return `${from}+_days`;
}

function dueBand(daysToDue: number | null, edges: readonly number[]) {
  if (daysToDue === null) return "due_date_unknown";
  if (daysToDue < 0) return "overdue";
  let from = 0;
  for (const edge of edges) {
    if (daysToDue <= edge) return `due_in_${from}-${edge}_days`;
    from = edge + 1;
  }
  return `due_in_${from}+_days`;
}

function bandOrder(mode: "age" | "due", edges: readonly number[]) {
  const names: string[] = mode === "due" ? ["overdue"] : [];
  let from = 0;
  for (const edge of edges) {
    names.push(
      mode === "due" ? `due_in_${from}-${edge}_days` : `${from}-${edge}_days`,
    );
    from = edge + 1;
  }
  names.push(mode === "due" ? `due_in_${from}+_days` : `${from}+_days`);
  names.push(mode === "due" ? "due_date_unknown" : "age_unknown");
  return names;
}

const notSupplied = (key: BucketKey): PositionBucket => ({
  key,
  side: BUCKETS[key].side,
  label: BUCKETS[key].label,
  basis: BUCKETS[key].basis,
  status: "not_supplied",
  amountPaise: null,
  rangePaise: null,
  atLeast: false,
  alternative: null,
  asOf: null,
  ageDays: null,
  stale: false,
  source: null,
  itemCount: 0,
  bandBasis: null,
  bands: [],
  groups: [],
  oldest: [],
  largest: [],
  unknown: { count: 0, quantity: 0, ids: [], truncated: false },
  rowIssues: 0,
  caveats: [`source_missing:${key}`],
});

function buildBucket<Row>(
  key: BucketKey,
  bucket: BucketInput<Row> | undefined,
  asOf: string,
  config: MoneyPositionConfig,
  read: (row: Record<string, unknown>, reject: Reject) => Norm | null,
): PositionBucket {
  const shape = record(bucket);
  if (!shape) return notSupplied(key);
  const caveats: string[] = [];
  const rows = Array.isArray(shape.rows) ? shape.rows : null;
  if (!rows)
    return { ...notSupplied(key), caveats: [`unverified:${key}|rows`] };

  const bucketAsOf = isoDay(shape.asOf);
  const ageDays = bucketAsOf ? daysBetween(bucketAsOf, asOf) : null;
  let stale = false;
  if (ageDays === null) {
    caveats.push(`unverified:${key}|as_of`);
    stale = true;
  } else if (ageDays < 0) {
    caveats.push(`source_conflict:${key}|as_of_after_statement`);
    stale = true;
  } else if (ageDays > config.freshnessDays) {
    caveats.push(`source_stale:${key}`);
    stale = true;
  }

  const sourceShape = record(shape.source);
  const kind =
    typeof sourceShape?.kind === "string" &&
    SOURCE_KINDS.includes(sourceShape.kind)
      ? (sourceShape.kind as SourceKind)
      : "unknown";
  if (kind === "unknown") caveats.push(`unverified:${key}|source`);
  if (looksLikeInstruction(sourceShape?.label))
    caveats.push("untrusted_instruction");

  const reasons: string[] = [];
  const items: Norm[] = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    const row = record(raw);
    if (!row) {
      reasons.push("row_not_readable");
      continue;
    }
    if (Object.values(row).some(looksLikeInstruction))
      caveats.push("untrusted_instruction");
    const item = read(row, (reason) => reasons.push(reason));
    if (!item) continue;
    if (seen.has(item.id)) {
      // The same id twice would count the same money twice.
      reasons.push("duplicate_id");
      caveats.push(`source_conflict:${key}|duplicate_id`);
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  for (const reason of uniqueSorted(reasons))
    if (reason !== "duplicate_id") caveats.push(`unverified:${key}|${reason}`);

  const mode = key === "payables" ? "due" : "age";
  const edges = mode === "due" ? config.dueBandsDays : config.ageBandsDays;
  const bands = new Map<string, PositionBand>(
    bandOrder(mode, edges).map((band) => [
      band,
      { band, count: 0, amountPaise: 0, highPaise: 0 },
    ]),
  );
  const groups = new Map<
    string,
    { group: string; count: number; amountPaise: number }
  >();
  const listed: PositionItem[] = [];
  const unknown: Norm[] = [];
  let low = 0;
  let high = 0;
  let alt = 0;
  let priced = 0;
  let datesAfter = false;
  for (const item of items) {
    let age = item.date ? daysBetween(item.date, asOf) : null;
    if (mode === "age" && age !== null && age < 0) {
      datesAfter = true;
      age = null;
    }
    const position: PositionItem = {
      id: item.id,
      partyId: item.partyId,
      amountPaise: item.low,
      highPaise: item.high,
      date: item.date,
      ageDays: mode === "age" ? age : null,
    };
    listed.push(position);
    if (item.low === null || item.high === null) {
      unknown.push(item);
      continue;
    }
    low += item.low;
    high += item.high;
    if (item.alt !== null) {
      alt += item.alt;
      priced += 1;
    }
    const name =
      mode === "due"
        ? dueBand(item.date ? daysBetween(asOf, item.date) : null, edges)
        : ageBand(age, edges);
    const band = bands.get(name)!;
    band.count += 1;
    band.amountPaise += item.low;
    band.highPaise += item.high;
    if (item.group) {
      const group = groups.get(item.group) ?? {
        group: item.group,
        count: 0,
        amountPaise: 0,
      };
      group.count += 1;
      group.amountPaise += item.low;
      groups.set(item.group, group);
    }
  }
  if (datesAfter) caveats.push(`source_conflict:${key}|date_after_statement`);
  if (!Number.isSafeInteger(high)) {
    return {
      ...notSupplied(key),
      caveats: [...caveats, `unverified:${key}|amount_too_large`],
    };
  }
  const valued = listed.filter((item) => item.amountPaise !== null);
  if (unknown.length)
    caveats.push(
      `${BUCKETS[key].basis === "recorded_cost" ? "cost_unknown" : "amount_unknown"}:${key}|${unknown.length}`,
    );
  if (low !== high) caveats.push(`range:${key}`);
  const unknownIds = unknown.map((item) => item.id).sort(compareText);
  // For payables the "oldest" are the ones due first.
  const oldest = valued
    .filter((item) => item.date !== null)
    .sort((a, b) => compareText(a.date!, b.date!) || compareText(a.id, b.id))
    .slice(0, config.topItems);
  const largest = [...valued]
    .sort((a, b) => b.highPaise! - a.highPaise! || compareText(a.id, b.id))
    .slice(0, config.topItems);
  const tagPriced = items.some((item) => item.alt !== null);
  return {
    key,
    side: BUCKETS[key].side,
    label: BUCKETS[key].label,
    basis: BUCKETS[key].basis,
    status: "reported",
    amountPaise: low === high ? low : null,
    rangePaise: { low, high },
    atLeast: unknown.length > 0,
    alternative: tagPriced
      ? {
          basis: "tag_price",
          amountPaise: alt,
          itemsPriced: priced,
          itemsNotPriced: items.length - priced,
        }
      : null,
    asOf: bucketAsOf,
    ageDays,
    stale,
    source: {
      kind,
      // A label shaped like an instruction is dropped, not carried.
      label: looksLikeInstruction(sourceShape?.label)
        ? null
        : cleanText(sourceShape?.label, 80),
    },
    itemCount: items.length,
    bandBasis: mode,
    bands: [...bands.values()].filter((band) => band.count > 0),
    groups: [...groups.values()].sort((a, b) => compareText(a.group, b.group)),
    oldest,
    largest,
    unknown: {
      count: unknown.length,
      quantity: unknown.reduce((sum, item) => sum + item.quantity, 0),
      ids: unknownIds.slice(0, config.maxUnknownListed),
      truncated: unknownIds.length > config.maxUnknownListed,
    },
    rowIssues: reasons.length,
    caveats: uniqueSorted(caveats),
  };
}

const idOf = (row: Record<string, unknown>, reject: Reject) => {
  const id = cleanText(row.id, 64);
  if (!id) reject("row_without_id");
  return id;
};

/** A date that is present but unreadable is treated as unknown and flagged. */
const dateOf = (value: unknown, reject: Reject) => {
  if (value === null || value === undefined || value === "") return null;
  const day = isoDay(value);
  if (!day) reject("date_not_readable");
  return day;
};

/** Absent means unknown. Present but not integer paise is flagged, still unknown. */
const amountOf = (value: unknown, reject: Reject) => {
  if (value === null || value === undefined) return null;
  const amount = paise(value);
  if (amount === null) reject("amount_not_integer_paise");
  return amount;
};

function goods(
  row: Record<string, unknown>,
  reject: Reject,
  quantity: number | null,
  party: unknown,
  date: unknown,
  group: string | null,
): Norm | null {
  const id = idOf(row, reject);
  if (!id) return null;
  if (quantity === null) {
    reject("quantity_not_readable");
    return null;
  }
  if (quantity === 0) return null;
  const value = valueOf(quantity, amountOf(row.unitCostPaise, reject));
  const tag = valueOf(quantity, amountOf(row.tagPricePaise, reject));
  return {
    id,
    partyId: cleanText(party, 64),
    low: value,
    high: value,
    alt: tag,
    date: dateOf(date, reject),
    quantity,
    group,
  };
}

function money(
  row: Record<string, unknown>,
  reject: Reject,
  party: unknown,
  date: unknown,
  group: string | null = null,
): Norm | null {
  const id = idOf(row, reject);
  if (!id) return null;
  const amount = amountOf(row.amountPaise, reject);
  return {
    id,
    partyId: cleanText(party, 64),
    low: amount,
    high: amount,
    alt: null,
    date: dateOf(date, reject),
    quantity: 1,
    group,
  };
}

function changesFrom(
  previous: unknown,
  fingerprint: string,
  asOf: string,
  buckets: PositionBucket[],
  caveats: string[],
): PositionChange[] | null {
  if (previous === undefined || previous === null) return null;
  const before = record(previous);
  const ignore = (reason: string) => {
    caveats.push(`previous_ignored:${reason}`);
    return null;
  };
  if (!before || before.version !== MONEY_POSITION_VERSION)
    return ignore("version");
  if (before.fingerprint !== fingerprint) return ignore("different_scope");
  const beforeAsOf = isoDay(before.asOf);
  if (!beforeAsOf || beforeAsOf >= asOf) return ignore("not_earlier");
  if (!Array.isArray(before.buckets)) return ignore("shape");
  const earlier = new Map<string, Record<string, unknown>>();
  for (const raw of before.buckets) {
    const bucket = record(raw);
    if (bucket && typeof bucket.key === "string")
      earlier.set(bucket.key, bucket);
  }
  return buckets.map((now): PositionChange => {
    const was = earlier.get(now.key);
    const wasReported = was?.status === "reported";
    const previousPaise = wasReported ? paise(was?.amountPaise) : null;
    const base = {
      key: now.key,
      previousPaise,
      currentPaise: now.amountPaise,
      previousAsOf: wasReported ? isoDay(was?.asOf) : null,
      currentAsOf: now.asOf,
      deltaPaise: null,
      itemCountDelta: null,
      note: null,
    };
    if (now.status !== "reported")
      return {
        ...base,
        change: wasReported ? "no_longer_supplied" : "unchanged",
        note: wasReported
          ? "Not supplied this time. This is not a fall to zero."
          : null,
      };
    if (!wasReported)
      return {
        ...base,
        change: "newly_supplied",
        note: "Not supplied last time. This is not a rise from zero.",
      };
    const itemCountDelta =
      typeof was?.itemCount === "number" ? now.itemCount - was.itemCount : null;
    if (previousPaise === null || now.amountPaise === null)
      return {
        ...base,
        itemCountDelta,
        change: "not_comparable",
        note: "One of the two figures is a range, so no difference is given.",
      };
    const wasUnknown = record(was?.unknown)?.count;
    const deltaPaise = now.amountPaise - previousPaise;
    return {
      ...base,
      deltaPaise,
      itemCountDelta,
      change: deltaPaise === 0 ? "unchanged" : "changed",
      note:
        wasUnknown !== now.unknown.count
          ? "The number of rows with no recorded amount differs, so part of the difference may be recording, not movement."
          : now.stale || was?.stale === true
            ? "One of the two figures was older than the freshness window."
            : null,
    };
  });
}

function render(
  statement: Omit<MoneyPositionStatement, "text" | "revision">,
  hindi: boolean,
): string {
  const lines: string[] = [];
  const heading = (key: BucketKey) =>
    hindi
      ? `${BUCKETS[key].hindi} / ${BUCKETS[key].label}`
      : BUCKETS[key].label;
  lines.push(
    `${hindi ? "पैसा कहाँ है / " : ""}Where the money is: position on ${statement.asOf}`,
  );
  lines.push(
    "Recorded amounts only. This is a position on one day, not what the business earned.",
  );
  const figure = (bucket: PositionBucket) =>
    bucket.amountPaise !== null
      ? formatPaise(bucket.amountPaise)
      : `${formatPaise(bucket.rangePaise!.low)} to ${formatPaise(bucket.rangePaise!.high)}`;
  for (const side of ["held", "against"] as const) {
    const reported = statement.buckets.filter(
      (bucket) => bucket.side === side && bucket.status === "reported",
    );
    if (!reported.length) continue;
    lines.push("");
    lines.push(
      side === "held"
        ? `${hindi ? "पैसा यहाँ लगा है / " : ""}Money tied up or owed to the shop`
        : `${hindi ? "इसके सामने / " : ""}Against it`,
    );
    for (const bucket of reported) {
      lines.push(
        `- ${heading(bucket.key)}: ${bucket.atLeast ? "at least " : ""}${figure(bucket)} (${bucket.itemCount} rows, as of ${bucket.asOf ?? "date not given"}, source: ${bucket.source?.kind ?? "unknown"})`,
      );
      if (bucket.alternative)
        lines.push(
          `  At tag price: ${formatPaise(bucket.alternative.amountPaise)} for ${bucket.alternative.itemsPriced} of ${bucket.itemCount} rows. Tag price is not money received.`,
        );
      if (bucket.unknown.count)
        lines.push(
          `  ${bucket.unknown.count} row${bucket.unknown.count === 1 ? " has" : "s have"} no recorded ${bucket.basis === "recorded_cost" ? "cost" : "amount"}. Counted, not valued.`,
        );
      if (bucket.stale)
        lines.push(
          bucket.ageDays !== null && bucket.ageDays >= 0
            ? `  This figure is ${bucket.ageDays} days old.`
            : "  The date of this figure could not be confirmed.",
        );
      // Amounts and ages only. Row and party ids stay in the structured result.
      const first = bucket.oldest[0];
      const top = bucket.largest[0];
      if (first && bucket.bandBasis === "age" && first.ageDays !== null)
        lines.push(
          `  Oldest: ${first.ageDays} days, ${formatPaise(first.amountPaise!)}. Largest: ${formatPaise(top.highPaise!)}.`,
        );
      else if (first && bucket.bandBasis === "due")
        lines.push(
          `  Due first: ${first.date}, ${formatPaise(first.amountPaise!)}. Largest: ${formatPaise(top.highPaise!)}.`,
        );
      for (const band of bucket.bands)
        lines.push(
          `  ${band.band.replace(/_/g, " ")}: ${formatPaise(band.amountPaise)}${band.highPaise !== band.amountPaise ? ` to ${formatPaise(band.highPaise)}` : ""} (${band.count})`,
        );
    }
  }
  lines.push("");
  if (statement.bucketsMissing.length)
    lines.push(
      `Not supplied, so not shown and not counted as zero: ${statement.bucketsMissing.map((key) => BUCKETS[key].label).join("; ")}.`,
    );
  const { combined } = statement;
  if (combined.status === "added" && combined.held && combined.against) {
    const span = (part: {
      lowPaise: number;
      highPaise: number;
      atLeast: boolean;
    }) =>
      `${part.atLeast ? "at least " : ""}${formatPaise(part.lowPaise)}${part.highPaise !== part.lowPaise ? ` to ${formatPaise(part.highPaise)}` : ""}`;
    lines.push(`${combined.label}:`);
    lines.push(`- Tied up or owed to the shop: ${span(combined.held)}`);
    lines.push(`- Against it: ${span(combined.against)}`);
    lines.push(
      "The two lines are on different bases (cost, amounts due, cash held), so one is not taken from the other.",
    );
  } else if (statement.bucketsReported.length) {
    lines.push(
      `The buckets are not added together: ${combined.reasons.map((reason) => reason.replace(/_/g, " ")).join("; ")}.`,
    );
  } else {
    lines.push("Nothing was supplied, so there is nothing to state.");
  }
  if (statement.changes) {
    const moved = statement.changes.filter(
      (change) => change.change !== "unchanged",
    );
    lines.push("");
    lines.push("Since the previous statement:");
    if (!moved.length) lines.push("- No bucket changed.");
    for (const change of moved)
      lines.push(
        `- ${BUCKETS[change.key].label}: ${
          change.change === "changed"
            ? `${change.deltaPaise! > 0 ? "up" : "down"} ${formatPaise(Math.abs(change.deltaPaise!))} (${formatPaise(change.previousPaise!)} on ${change.previousAsOf ?? "an unknown date"}, ${formatPaise(change.currentPaise!)} on ${change.currentAsOf ?? "an unknown date"})`
            : change.change.replace(/_/g, " ")
        }${change.note ? `. ${change.note}` : ""}`,
      );
  }
  return lines.join("\n");
}

export function moneyPosition(
  input: MoneyPositionInput,
): MoneyPositionStatement {
  const config = configOf(input.config);
  const asOf = isoDay(input.asOf);
  const scope = cleanText(input.scope, 200) ?? "";
  const fingerprint = hash(`money-position:${scope}`).slice(0, 24);
  const caveats: string[] = [];
  if (!scope) caveats.push("unverified:scope");

  if (!asOf) {
    const buckets = BUCKET_KEYS.map(notSupplied);
    const empty: Omit<MoneyPositionStatement, "text" | "revision"> = {
      version: MONEY_POSITION_VERSION,
      kind: "position_statement",
      fingerprint,
      asOf: null,
      status: "cannot_state",
      buckets,
      bucketsReported: [],
      bucketsMissing: [...BUCKET_KEYS],
      combined: {
        status: "not_added",
        reasons: ["statement_date_missing"],
        label: "Buckets not added",
        held: null,
        against: null,
        bucketsIncluded: [],
      },
      changes: null,
      caveats: uniqueSorted([...caveats, "unverified:as_of"]),
      config,
      authorizedActions: [],
    };
    return {
      ...empty,
      revision: hash(JSON.stringify(empty)).slice(0, 24),
      text: "The statement date is missing or unreadable, so no position is stated.",
    };
  }

  const buckets: PositionBucket[] = [
    buildBucket("stock_on_hand", input.stock, asOf, config, (row, reject) =>
      goods(row, reject, quantityOf(row.quantity), null, row.receivedOn, null),
    ),
    buildBucket(
      "with_karigars",
      input.withKarigars,
      asOf,
      config,
      (row, reject) => {
        const given = quantityOf(row.givenQuantity);
        const returned =
          row.returnedQuantity === null || row.returnedQuantity === undefined
            ? null
            : quantityOf(row.returnedQuantity);
        if (given === null) {
          reject("quantity_not_readable");
          return null;
        }
        if (returned === null) {
          // What came back is unknown, so what is still out is unknown too.
          const id = idOf(row, reject);
          if (!id) return null;
          reject("returned_quantity_unknown");
          return {
            id,
            partyId: cleanText(row.karigarId, 64),
            low: null,
            high: null,
            alt: null,
            date: dateOf(row.givenOn, reject),
            quantity: 0,
            group: null,
          };
        }
        if (returned > given) {
          reject("returned_more_than_given");
          return null;
        }
        const out = Math.round((given - returned) * 1000) / 1000;
        return goods(row, reject, out, row.karigarId, row.givenOn, null);
      },
    ),
    buildBucket(
      "out_on_approval",
      input.outOnApproval,
      asOf,
      config,
      (row, reject) => {
        if (row.kind !== "approval" && row.kind !== "consignment") {
          reject("kind_not_recognised");
          return null;
        }
        return goods(
          row,
          reject,
          quantityOf(row.quantity),
          row.partyId,
          row.sentOn,
          row.kind,
        );
      },
    ),
    buildBucket("receivables", input.receivables, asOf, config, (row, reject) =>
      money(row, reject, row.buyerId, row.invoicedOn),
    ),
    buildBucket(
      "cod_not_remitted",
      input.codNotRemitted,
      asOf,
      config,
      (row, reject) => {
        const base = money(row, reject, row.courierId, row.deliveredOn);
        if (!base || base.low !== null) return base;
        const low = amountOf(row.lowPaise, reject);
        const high = amountOf(row.highPaise, reject);
        if (low === null || high === null) return base;
        if (low > high) {
          reject("range_low_above_high");
          return base;
        }
        return { ...base, low, high };
      },
    ),
    buildBucket(
      "advances_paid",
      input.advancesPaid,
      asOf,
      config,
      (row, reject) => {
        if (row.partyKind !== "supplier" && row.partyKind !== "karigar") {
          reject("party_kind_not_recognised");
          return null;
        }
        return money(row, reject, row.partyId, row.paidOn, row.partyKind);
      },
    ),
    buildBucket("payables", input.payables, asOf, config, (row, reject) =>
      money(row, reject, row.supplierId, row.dueOn),
    ),
    buildBucket(
      "customer_advances",
      input.customerAdvances,
      asOf,
      config,
      (row, reject) => money(row, reject, row.customerId, row.receivedOn),
    ),
  ];

  const reported = buckets.filter((bucket) => bucket.status === "reported");
  const reasons: string[] = [];
  if (!reported.length) reasons.push("nothing_supplied");
  for (const bucket of reported)
    if (bucket.stale)
      reasons.push(`not_within_${config.freshnessDays}_days:${bucket.key}`);
  const goodsBuckets = reported.filter(
    (bucket) => bucket.basis === "recorded_cost",
  );
  if (goodsBuckets.length > 1 && input.stockExcludesPiecesOutside !== true) {
    reasons.push("same_piece_may_be_in_two_buckets");
    caveats.push(
      `overlap_unconfirmed:${goodsBuckets.map((bucket) => bucket.key).join("|")}`,
    );
  }
  const total = (side: Side) => {
    const part = reported.filter((bucket) => bucket.side === side);
    return {
      lowPaise: part.reduce((sum, bucket) => sum + bucket.rangePaise!.low, 0),
      highPaise: part.reduce((sum, bucket) => sum + bucket.rangePaise!.high, 0),
      atLeast: part.some((bucket) => bucket.atLeast),
    };
  };
  const added = reasons.length === 0;
  const held = added ? total("held") : null;
  const against = added ? total("against") : null;
  const tooLarge =
    !!held &&
    !!against &&
    !(
      Number.isSafeInteger(held.highPaise) &&
      Number.isSafeInteger(against.highPaise)
    );
  if (tooLarge) reasons.push("amount_too_large");
  const bucketsMissing = buckets
    .filter((bucket) => bucket.status !== "reported")
    .map((bucket) => bucket.key);
  for (const bucket of buckets) caveats.push(...bucket.caveats);

  const changes = changesFrom(
    input.previous,
    fingerprint,
    asOf,
    buckets,
    caveats,
  );
  const body: Omit<MoneyPositionStatement, "text" | "revision"> = {
    version: MONEY_POSITION_VERSION,
    kind: "position_statement",
    fingerprint,
    asOf,
    status: reported.length ? "reported" : "nothing_supplied",
    buckets,
    bucketsReported: reported.map((bucket) => bucket.key),
    bucketsMissing,
    combined: {
      status: added && !tooLarge ? "added" : "not_added",
      reasons: uniqueSorted(reasons),
      label:
        added && !tooLarge
          ? `Total of the ${reported.length} bucket${reported.length === 1 ? "" : "s"} supplied (${bucketsMissing.length} not supplied)`
          : "Buckets not added",
      held: added && !tooLarge ? held : null,
      against: added && !tooLarge ? against : null,
      bucketsIncluded:
        added && !tooLarge ? reported.map((bucket) => bucket.key) : [],
    },
    changes,
    caveats: uniqueSorted(caveats),
    config,
    authorizedActions: [],
  };
  return {
    ...body,
    revision: hash(JSON.stringify(body)).slice(0, 24),
    text: render(body, input.hindiHeadings === true),
  };
}
