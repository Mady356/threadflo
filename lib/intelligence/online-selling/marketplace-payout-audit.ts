/**
 * Marketplace payout audit: does a marketplace settlement report add up, and does it agree with the shop's own orders?
 *
 * Stand-alone from two files: the marketplace's settlement or payout report, and the shop's own order list for that
 * marketplace. A column-mapping step (suggestColumnMapping, then a person confirms) says which column is which.
 *
 * No marketplace's fee rules are built in. The only numbers used are the file's own columns and, when supplied, an
 * explicit rate card. It is not known whether any pilot shop sells on a marketplace; this is generic on purpose.
 *
 * Pure: reads and proposes. No row is echoed back; evidence is order ids, amounts in paise and, for penalties, a short
 * snippet of the file's reason text (untrusted data, never instructions). `authorizedActions` is always [].
 */
import {
  DAY_MS,
  isoMs,
  label,
  paiseFromText,
  safeSnippet,
  stableHash,
} from "./shared";

export const PAYOUT_AUDIT_VERSION =
  "online-selling-marketplace-payout-audit-v1";

/** Which column of the settlement file holds what. Names are the file's own headers, exactly as written. */
export type ColumnMapping = {
  orderId: string;
  saleAmount: string;
  netPayout: string;
  commission?: string;
  shippingFee?: string;
  otherFees?: string[];
  penalties?: string;
  penaltyReason?: string;
  /** Tax collected by the marketplace, TCS, TDS: every such column. */
  tax?: string[];
  /** Amount taken back for returns. */
  returns?: string;
  settlementDate?: string;
  payoutId?: string;
  /** Columns a person has confirmed are not amounts taken from the payout (quantity, pin code, and so on). */
  ignored?: string[];
  /** How the file writes a deduction. Inferred from the file, with a caveat, when not given. */
  deductionSign?: "positive" | "negative";
};
type SingleField =
  | "orderId"
  | "saleAmount"
  | "netPayout"
  | "commission"
  | "shippingFee"
  | "penalties"
  | "penaltyReason"
  | "returns"
  | "settlementDate"
  | "payoutId";
/** Generic header words only. Not taken from any marketplace's documentation. */
const HEADER_HINTS: Array<[SingleField | "tax" | "otherFees", RegExp]> = [
  ["orderId", /\border\b.*\b(id|no|number|ref)\b/],
  [
    "penaltyReason",
    /\b(penalty|penalties|fine)\b.*\b(reason|remark|remarks|type|description)\b/,
  ],
  ["penalties", /\b(penalty|penalties|fine|fines)\b/],
  ["commission", /\bcommission\b/],
  ["shippingFee", /\b(shipping|logistics|freight|delivery|courier)\b/],
  ["tax", /\b(tcs|tds|gst|igst|cgst|sgst|tax)\b/],
  ["returns", /\b(return|returns|refund|refunds)\b/],
  [
    "netPayout",
    /\b(net|payout|settlement|settled)\b.*\b(amount|payout|value|total)\b|\bnet (payout|settlement)\b/,
  ],
  [
    "saleAmount",
    /\b(sale|sales|selling|gross|order|item|invoice)\b.*\b(amount|price|value|total)\b/,
  ],
  ["settlementDate", /\b(settlement|payout|payment)\b.*\bdate\b/],
  [
    "payoutId",
    /\b(payout|settlement|payment)\b.*\b(id|ref|reference|utr)\b|\butr\b/,
  ],
  ["otherFees", /\b(fee|fees|charge|charges)\b/],
];
const REQUIRED: SingleField[] = ["orderId", "saleAmount", "netPayout"];

/**
 * A first guess at the mapping from the headers alone, for a person to confirm or correct. A field that two headers
 * could fill is left out and listed under `ambiguous`; nothing is chosen between them.
 */
export function suggestColumnMapping(headers: string[]): {
  mapping: Partial<ColumnMapping>;
  missing: string[];
  ambiguous: Record<string, string[]>;
  unmapped: string[];
} {
  const hits = new Map<string, string[]>();
  const unmapped: string[] = [];
  for (const header of headers) {
    const key = label(header).replace(/[^a-z0-9]+/g, " ");
    const field = HEADER_HINTS.find(([, pattern]) => pattern.test(key))?.[0];
    if (field) hits.set(field, [...(hits.get(field) ?? []), header]);
    else unmapped.push(header);
  }
  const mapping: Record<string, string | string[]> = {};
  const ambiguous: Record<string, string[]> = {};
  for (const [field, list] of hits) {
    if (field === "tax" || field === "otherFees") mapping[field] = list;
    else if (list.length === 1) mapping[field] = list[0];
    else ambiguous[field] = list;
  }
  return {
    mapping: mapping as Partial<ColumnMapping>,
    missing: REQUIRED.filter((field) => !(field in mapping)),
    ambiguous,
    unmapped,
  };
}

/** The shop's own record of an order sold on this marketplace. No customer details. */
export type ShopOrder = {
  orderId: string;
  saleAmountPaise?: number | null;
  shippedAt?: string | null;
  cancelled?: boolean | null;
  /** true: the shop has the piece back. false: it does not. null or undefined: not known. */
  returnReceived?: boolean | null;
};
const YES = new Set(["yes", "y", "true", "1", "received"]);
const NO = new Set(["no", "n", "false", "0", "not received"]);
const yesNo = (value: string | undefined) =>
  YES.has(label(value)) ? true : NO.has(label(value)) ? false : null;
/** The shop's order list (rows of a CSV) to ShopOrder, with the shop's own column names. Unreadable cells stay unknown. */
export function shopOrdersFromRecords(
  rows: Record<string, string>[],
  columns: {
    orderId: string;
    saleAmount?: string;
    shippedAt?: string;
    cancelled?: string;
    returnReceived?: string;
  },
): ShopOrder[] {
  return rows
    .filter((row) => (row[columns.orderId] ?? "").trim())
    .map((row) => ({
      orderId: row[columns.orderId],
      saleAmountPaise: columns.saleAmount
        ? paiseFromText(row[columns.saleAmount])
        : null,
      shippedAt: columns.shippedAt ? row[columns.shippedAt] || null : null,
      cancelled: columns.cancelled ? yesNo(row[columns.cancelled]) : null,
      returnReceived: columns.returnReceived
        ? yesNo(row[columns.returnReceived])
        : null,
    }));
}

/** The shop's agreed rates, typed in by the shop. Nothing here has a default. */
export type RateCard = {
  /** Commission as basis points of the sale amount (1200 = 12%). */
  commissionBp?: number;
  /** The most the shipping fee should be on one line. */
  shippingFeeMaxPaise?: number;
  /** The most all other fees together should be on one line. */
  otherFeesMaxPaise?: number;
};
export type PayoutAuditConfig = {
  /** An order shipped this many days before the end of the settlement period and not in the file is a finding. */
  unsettledAfterDays: number;
  /** Differences up to this many paise are rounding, not findings. */
  tolerancePaise: number;
};
/** This agent's choices, not calibrated on real data and not any marketplace's settlement terms. */
export const PAYOUT_AUDIT_DEFAULTS: PayoutAuditConfig = {
  unsettledAfterDays: 30,
  tolerancePaise: 100,
};

export type PayoutAuditInput = {
  asOf: string;
  settlement: { rows: Record<string, string>[] };
  mapping: ColumnMapping;
  /** undefined: the shop's order list was not supplied, so the checks that need it are skipped. */
  shopOrders?: ShopOrder[];
  rateCard?: RateCard;
  /** What the marketplace says it paid: one total for the file, or one per payout id. */
  statedPayouts?: Array<{ payoutId?: string | null; totalPaise: number }>;
  /** The dates the settlement file covers. `to` falls back to the latest settlement date in the file. */
  settlementPeriod?: { from?: string | null; to?: string | null };
  config?: Partial<PayoutAuditConfig>;
};

export type PayoutFindingKind =
  | "paid_short"
  | "paid_more_than_stated"
  | "fee_above_rate_card"
  | "penalty_charged"
  | "return_deducted_no_return_received"
  | "shipped_not_settled"
  | "duplicate_deduction"
  | "duplicate_line"
  | "payout_total_mismatch"
  | "sale_amount_differs"
  | "settled_order_not_in_shop_list";
export type PayoutFinding = {
  rank: number;
  kind: PayoutFindingKind;
  orderId: string | null;
  payoutId: string | null;
  /** Rupees in question, in paise. null when the amount is not known. */
  amountPaise: number | null;
  /** Row numbers in the settlement file, counting the header as row 1. */
  rows: number[];
  evidence: Record<string, string | number | null>;
  caveats: string[];
  fingerprint: string;
  revision: string;
  authorizedActions: [];
};
export type PayoutAuditReport = {
  agent: "online_selling.marketplace_payout_audit";
  version: string;
  asOf: string;
  summary: {
    lines: number;
    linesChecked: number;
    orders: number;
    shopOrders: number | null;
    findings: number;
  };
  /** Per kind. Kinds can overlap on the same rupees, so these are not added into one grand total. */
  inQuestionByKind: Partial<
    Record<
      PayoutFindingKind,
      { findings: number; amountPaise: number; amountUnknown: number }
    >
  >;
  findings: PayoutFinding[];
  /** Columns with amounts in them that the mapping neither uses nor ignores. */
  unmappedAmountColumns: string[];
  caveats: string[];
  authorizedActions: [];
};

const orderKey = (value: string | null | undefined) =>
  (value ?? "").replace(/\s+/g, "").toUpperCase();
const FEES = [
  "commission",
  "shippingFee",
  "otherFees",
  "penalties",
  "tax",
  "returns",
] as const;
type Fee = (typeof FEES)[number];
type Line = {
  row: number;
  orderId: string;
  payoutId: string | null;
  sale: number | null;
  net: number | null;
  fee: Record<Fee, number>;
  unreadable: boolean;
  dateMs: number | null;
  reason: string | null;
};

export function payoutAudit(input: PayoutAuditInput): PayoutAuditReport {
  const config = { ...PAYOUT_AUDIT_DEFAULTS, ...input.config };
  const { mapping } = input;
  const caveats = new Set<string>();
  const rows = input.settlement?.rows ?? [];
  const asOfMs = isoMs(input.asOf);
  if (asOfMs === null) caveats.add("as_of_unreadable");

  const feeColumns: Record<Fee, string[]> = {
    commission: mapping.commission ? [mapping.commission] : [],
    shippingFee: mapping.shippingFee ? [mapping.shippingFee] : [],
    otherFees: mapping.otherFees ?? [],
    penalties: mapping.penalties ? [mapping.penalties] : [],
    tax: mapping.tax ?? [],
    returns: mapping.returns ? [mapping.returns] : [],
  };
  const present = new Set(rows.flatMap((row) => Object.keys(row)));
  const report = (
    findings: PayoutFinding[],
    extra: Partial<PayoutAuditReport> = {},
  ): PayoutAuditReport => ({
    agent: "online_selling.marketplace_payout_audit",
    version: PAYOUT_AUDIT_VERSION,
    asOf: input.asOf,
    summary: {
      lines: rows.length,
      linesChecked: 0,
      orders: 0,
      shopOrders: input.shopOrders?.length ?? null,
      findings: 0,
    },
    inQuestionByKind: {},
    findings,
    unmappedAmountColumns: [],
    caveats: [...caveats].sort(),
    authorizedActions: [],
    ...extra,
  });
  if (!rows.length) {
    caveats.add("source_missing:settlement_rows");
    return report([]);
  }
  const mappedColumns = [
    mapping.orderId,
    mapping.saleAmount,
    mapping.netPayout,
    mapping.penaltyReason,
    mapping.settlementDate,
    mapping.payoutId,
    ...FEES.flatMap((fee) => feeColumns[fee]),
  ].filter((name): name is string => Boolean(name));
  const absent = mappedColumns.filter((name) => !present.has(name));
  if (
    !mapping.orderId ||
    !mapping.saleAmount ||
    !mapping.netPayout ||
    absent.length
  ) {
    caveats.add(
      absent.length
        ? `mapping_names_columns_not_in_file:${absent.length}`
        : "mapping_incomplete",
    );
    return report([]);
  }
  for (const fee of FEES)
    if (!feeColumns[fee].length) caveats.add(`column_not_mapped:${fee}`);
  const settled = new Set([...mappedColumns, ...(mapping.ignored ?? [])]);
  const unmappedAmountColumns = [...present]
    .filter(
      (name) =>
        !settled.has(name) &&
        rows.some((row) => (paiseFromText(row[name]) ?? 0) !== 0),
    )
    .map((name) => safeSnippet(name, 40))
    .sort();
  if (unmappedAmountColumns.length)
    caveats.add(`unmapped_amount_columns:${unmappedAmountColumns.length}`);

  // How the file writes a deduction: as a positive number or as a negative one.
  let sign = mapping.deductionSign;
  let positive = 0,
    negative = 0;
  for (const row of rows)
    for (const fee of FEES)
      for (const name of feeColumns[fee]) {
        const value = paiseFromText(row[name]);
        if (value && value > 0) positive++;
        else if (value && value < 0) negative++;
      }
  if (!sign) {
    sign = negative > positive ? "negative" : "positive";
    if (positive + negative) caveats.add(`deduction_sign_inferred:${sign}`);
  }
  if (positive && negative)
    caveats.add("deduction_sign_mixed:credits_or_reversals_present");

  let noOrderId = 0,
    blanks = 0,
    unreadableLines = 0;
  const lines: Line[] = [];
  rows.forEach((row, index) => {
    const orderId = orderKey(row[mapping.orderId]);
    if (!orderId) {
      noOrderId++;
      return;
    }
    let unreadable = false;
    const fee = {} as Record<Fee, number>;
    for (const name of FEES) {
      fee[name] = 0;
      for (const columnName of feeColumns[name]) {
        const cell = (row[columnName] ?? "").trim();
        if (!cell || cell === "-") {
          blanks++;
          continue;
        }
        const value = paiseFromText(cell);
        if (value === null) unreadable = true;
        else fee[name] += sign === "negative" ? -value : value;
      }
    }
    const sale = paiseFromText(row[mapping.saleAmount]);
    const net = paiseFromText(row[mapping.netPayout]);
    if (sale === null || net === null) unreadable = true;
    if (unreadable) unreadableLines++;
    const reason = mapping.penaltyReason
      ? safeSnippet(row[mapping.penaltyReason] ?? "", 60)
      : "";
    lines.push({
      row: index + 2,
      orderId,
      payoutId: mapping.payoutId
        ? (row[mapping.payoutId] ?? "").trim() || null
        : null,
      sale,
      net,
      fee,
      unreadable,
      dateMs: mapping.settlementDate
        ? isoMs(row[mapping.settlementDate])
        : null,
      reason: reason || null,
    });
  });
  if (noOrderId) caveats.add(`rows_without_order_id:${noOrderId}_left_out`);
  if (blanks)
    caveats.add(`blank_deduction_cells_read_as_nothing_deducted:${blanks}`);
  if (unreadableLines)
    caveats.add(`amount_unreadable:${unreadableLines}_lines_not_checked`);

  type Draft = Omit<
    PayoutFinding,
    "rank" | "fingerprint" | "revision" | "authorizedActions"
  >;
  const drafts: Draft[] = [];
  const add = (
    kind: PayoutFindingKind,
    of: { orderId?: string | null; payoutId?: string | null; rows?: number[] },
    amountPaise: number | null,
    evidence: PayoutFinding["evidence"],
    findingCaveats: string[] = [],
  ) =>
    drafts.push({
      kind,
      orderId: of.orderId ?? null,
      payoutId: of.payoutId ?? null,
      amountPaise,
      rows: of.rows ?? [],
      evidence,
      caveats: findingCaveats,
    });
  const deductions = (line: Line) =>
    FEES.reduce((sum, fee) => sum + line.fee[fee], 0);
  const unverified = unmappedAmountColumns.length
    ? ["unverified:unmapped_amount_columns"]
    : [];

  // Each line against its own columns, and against the rate card when one was supplied.
  const card = input.rateCard;
  for (const line of lines) {
    if (line.unreadable || line.sale === null || line.net === null) continue;
    const stated = line.sale - deductions(line);
    const gap = stated - line.net;
    if (Math.abs(gap) > config.tolerancePaise)
      add(
        gap > 0 ? "paid_short" : "paid_more_than_stated",
        { orderId: line.orderId, payoutId: line.payoutId, rows: [line.row] },
        Math.abs(gap),
        {
          salePaise: line.sale,
          statedDeductionsPaise: deductions(line),
          netPayoutPaise: line.net,
        },
        unverified,
      );
    if (card && line.sale > 0) {
      const limits: Array<[Fee, number | undefined]> = [
        [
          "commission",
          typeof card.commissionBp === "number"
            ? Math.floor((line.sale * card.commissionBp) / 10000)
            : undefined,
        ],
        ["shippingFee", card.shippingFeeMaxPaise],
        ["otherFees", card.otherFeesMaxPaise],
      ];
      for (const [fee, limit] of limits)
        if (
          typeof limit === "number" &&
          feeColumns[fee].length &&
          line.fee[fee] - limit > config.tolerancePaise
        )
          add(
            "fee_above_rate_card",
            {
              orderId: line.orderId,
              payoutId: line.payoutId,
              rows: [line.row],
            },
            line.fee[fee] - limit,
            {
              fee,
              chargedPaise: line.fee[fee],
              rateCardPaise: limit,
              salePaise: line.sale,
            },
          );
    }
    if (line.fee.penalties > 0)
      add(
        "penalty_charged",
        { orderId: line.orderId, payoutId: line.payoutId, rows: [line.row] },
        line.fee.penalties,
        {
          reason: line.reason,
        },
        line.reason ? [] : ["source_missing:penalty_reason"],
      );
  }

  // The same deduction taken more than once on one order.
  const byOrder = new Map<string, Line[]>();
  for (const line of lines)
    byOrder.set(line.orderId, [...(byOrder.get(line.orderId) ?? []), line]);
  for (const [orderId, group] of byOrder) {
    const readable = group.filter((line) => !line.unreadable);
    const whole = new Map<string, Line[]>();
    for (const line of readable) {
      const key = stableHash([
        line.payoutId,
        line.sale,
        line.net,
        line.fee,
        line.dateMs,
      ]);
      whole.set(key, [...(whole.get(key) ?? []), line]);
    }
    for (const same of whole.values())
      if (same.length > 1 && (same[0].sale ?? 0) > 0)
        add(
          "duplicate_line",
          { orderId, payoutId: same[0].payoutId, rows: same.map((l) => l.row) },
          null,
          {
            times: same.length,
            netPayoutPaise: same[0].net,
          },
        );
    for (const fee of FEES) {
      const amounts = new Map<number, Line[]>();
      for (const line of readable)
        if (line.fee[fee] > 0)
          amounts.set(line.fee[fee], [
            ...(amounts.get(line.fee[fee]) ?? []),
            line,
          ]);
      for (const [amount, same] of amounts)
        if (
          same.length > 1 &&
          same.filter((line) => (line.sale ?? 0) > 0).length <= 1
        )
          add(
            "duplicate_deduction",
            { orderId, rows: same.map((l) => l.row) },
            amount * (same.length - 1),
            { fee, eachPaise: amount, times: same.length },
          );
    }
  }

  // Against the shop's own order list.
  if (input.shopOrders === undefined)
    caveats.add("source_missing:shop_orders:shop_checks_skipped");
  else {
    const shop = new Map<string, ShopOrder | null>();
    for (const order of input.shopOrders) {
      const key = orderKey(order.orderId);
      if (key) shop.set(key, shop.has(key) ? null : order);
    }
    const repeated = [...shop.values()].filter(
      (order) => order === null,
    ).length;
    if (repeated)
      caveats.add(`source_conflict:shop_order_repeated:${repeated}`);
    let returnUnknown = 0,
      shippedUnknown = 0;
    for (const [orderId, group] of byOrder) {
      if (!shop.has(orderId)) {
        add(
          "settled_order_not_in_shop_list",
          { orderId, rows: group.map((l) => l.row) },
          null,
          {},
        );
        continue;
      }
      const order = shop.get(orderId);
      if (!order) continue;
      const readable = group.filter((line) => !line.unreadable);
      const returned = readable.reduce(
        (sum, line) => sum + line.fee.returns,
        0,
      );
      if (returned > 0) {
        if (order.returnReceived === false)
          add(
            "return_deducted_no_return_received",
            {
              orderId,
              rows: readable.filter((l) => l.fee.returns > 0).map((l) => l.row),
            },
            returned,
            { returnDeductedPaise: returned },
          );
        else if (order.returnReceived !== true) returnUnknown++;
      }
      const sale = readable.reduce((sum, line) => sum + (line.sale ?? 0), 0);
      if (
        readable.length === group.length &&
        typeof order.saleAmountPaise === "number" &&
        Math.abs(order.saleAmountPaise - sale) > config.tolerancePaise
      )
        add(
          "sale_amount_differs",
          { orderId, rows: group.map((l) => l.row) },
          Math.abs(order.saleAmountPaise - sale),
          { shopSalePaise: order.saleAmountPaise, settlementSalePaise: sale },
        );
    }
    if (returnUnknown)
      caveats.add(`return_status_unknown:${returnUnknown}_orders_not_checked`);

    // Shipped, and the file should have reached it by now, but it is not in the file.
    const dates = lines
      .map((line) => line.dateMs)
      .filter((ms): ms is number => ms !== null);
    const periodTo =
      isoMs(input.settlementPeriod?.to) ??
      (dates.length ? Math.max(...dates) : null);
    if (periodTo === null || asOfMs === null)
      caveats.add("settlement_period_unknown:unsettled_check_skipped");
    else {
      if (!isoMs(input.settlementPeriod?.to))
        caveats.add("settlement_period_end_taken_from_latest_date_in_file");
      const horizon = Math.min(periodTo, asOfMs);
      for (const [orderId, order] of [...shop].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        if (!order || byOrder.has(orderId) || order.cancelled === true)
          continue;
        const shipped = isoMs(order.shippedAt);
        if (shipped === null) {
          shippedUnknown++;
          continue;
        }
        const days = Math.floor((horizon - shipped) / DAY_MS);
        if (days >= config.unsettledAfterDays)
          add(
            "shipped_not_settled",
            { orderId },
            typeof order.saleAmountPaise === "number"
              ? order.saleAmountPaise
              : null,
            {
              daysSinceShipped: days,
              shopSalePaise: order.saleAmountPaise ?? null,
            },
            order.cancelled === false
              ? []
              : ["unverified:cancelled_status_unknown"],
          );
      }
      if (shippedUnknown)
        caveats.add(
          `shipped_date_unknown:${shippedUnknown}_orders_not_checked`,
        );
    }
  }

  // What the marketplace says it paid, against the sum of the lines.
  for (const stated of input.statedPayouts ?? []) {
    const payoutId = stated.payoutId?.trim() || null;
    if (payoutId && !mapping.payoutId) {
      caveats.add("column_not_mapped:payoutId:payout_total_not_checked");
      continue;
    }
    const group = payoutId
      ? lines.filter((line) => line.payoutId === payoutId)
      : lines;
    if (!group.length || group.some((line) => line.net === null) || noOrderId) {
      caveats.add(
        !group.length
          ? "payout_not_in_file:total_not_checked"
          : noOrderId
            ? "rows_without_order_id:payout_total_not_checked"
            : "amount_unreadable:payout_total_not_checked",
      );
      continue;
    }
    const sum = group.reduce((total, line) => total + (line.net ?? 0), 0);
    if (Math.abs(sum - stated.totalPaise) > config.tolerancePaise)
      add(
        "payout_total_mismatch",
        { payoutId, rows: [] },
        Math.abs(sum - stated.totalPaise),
        {
          statedTotalPaise: stated.totalPaise,
          sumOfLinesPaise: sum,
          lines: group.length,
        },
      );
  }

  const findings = drafts
    .map((d) => ({
      ...d,
      fingerprint: stableHash([
        "payout",
        d.kind,
        d.orderId,
        d.payoutId,
        d.evidence.fee ?? null,
        d.rows,
      ]),
      revision: stableHash([
        d.kind,
        d.orderId,
        d.payoutId,
        d.amountPaise,
        d.evidence,
        d.rows,
        d.caveats,
      ]),
      authorizedActions: [] as [],
    }))
    .sort(
      (a, b) =>
        (b.amountPaise ?? -1) - (a.amountPaise ?? -1) ||
        a.kind.localeCompare(b.kind) ||
        a.fingerprint.localeCompare(b.fingerprint),
    )
    .map((finding, index) => ({ rank: index + 1, ...finding }));
  const inQuestionByKind: PayoutAuditReport["inQuestionByKind"] = {};
  for (const finding of findings) {
    const total = (inQuestionByKind[finding.kind] ??= {
      findings: 0,
      amountPaise: 0,
      amountUnknown: 0,
    });
    total.findings++;
    if (finding.amountPaise === null) total.amountUnknown++;
    else total.amountPaise += finding.amountPaise;
  }
  return report(findings, {
    summary: {
      lines: rows.length,
      linesChecked: lines.filter((line) => !line.unreadable).length,
      orders: byOrder.size,
      shopOrders: input.shopOrders?.length ?? null,
      findings: findings.length,
    },
    inQuestionByKind,
    unmappedAmountColumns,
    caveats: [...caveats].sort(),
  });
}
