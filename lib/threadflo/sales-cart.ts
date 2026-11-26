import type { VoucherLine } from "./voucher-config";
import { visitTotals, type SalesVisit } from "./sales-visit";
/** Draft-only presentation basis before bill-level adjustments. Issued invoice
 * projections use their immutable source snapshot, never this recalculation. */
export function checkoutItemTotals(visit: SalesVisit) {
  const document = {
    ...visit.document,
    h: {
      ...visit.document.h,
      discount_ch: 0,
      freight: 0,
      packing: 0,
      other_ch: 0,
    },
  };
  delete document.taxSnapshot;
  const totals = visitTotals({ ...visit, document });
  return {
    ...totals,
    items:
      totals.lines.reduce(
        (sum, line) => sum + Math.round(line.amount * 100),
        0,
      ) / 100,
  };
}
/** Presentation grouping only. Distinct variants, customer demand and handover
 * choices never collapse; every exact physical line/id remains intact. */
export function groupCartLines(lines: VoucherLine[], rateBreakdown = true) {
  const groups = new Map<string, VoucherLine[]>();
  for (const line of lines) {
    const key = JSON.stringify([
      line.pid || line.id,
      rateBreakdown ? line.rate : "",
      rateBreakdown ? line.disc : "",
      line.pieceColour || line.requestedColour || line.variant,
      line.pieceSize || line.requestedSize || "",
      line.service || "",
      line.reference || "",
      line.sourceSalesOrderId || "",
      line.sourceSalesOrderLineId || "",
      line.handover || "",
    ]);
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  return [...groups.values()];
}
