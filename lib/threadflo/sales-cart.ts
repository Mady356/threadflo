import type { VoucherLine } from "./voucher-config";
/** Presentation grouping only. Distinct variants, customer demand and handover
 * choices never collapse; every exact physical line/id remains intact. */
export function groupCartLines(lines: VoucherLine[]) {
  const groups = new Map<string, VoucherLine[]>();
  for (const line of lines) {
    const key = JSON.stringify([
      line.pid || line.id,
      line.rate,
      line.disc,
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
