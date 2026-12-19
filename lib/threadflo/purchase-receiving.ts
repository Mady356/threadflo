import {
  number,
  type VoucherDocument,
  type VoucherLine,
} from "./voucher-config";
import { receiptPartitions, type ReceiptPartition } from "./receipt-partitions";
import { countableGarment } from "./retail-workflow";

export const receiptQuantity = (line: VoucherLine) =>
  Number(line.receivedQty ?? line.qty);
const round = (value: number) => Math.round(value * 1000) / 1000;
export function receivingVariantPlan(line: VoucherLine): string | undefined {
  if (line.receiptVariantPlan) return String(line.receiptVariantPlan);
  const rows = receiptPartitions(line);
  return rows.length &&
    round(rows.reduce((sum, row) => sum + number(row.quantity), 0)) ===
      number(line.qty)
    ? JSON.stringify(
        rows.map(({ colour, size, quantity }) => ({ colour, size, quantity })),
      )
    : undefined;
}
/** The implicit balance is explicit in the editor, never assigned to an invented variant. */
export function receivingAllocations(
  line: VoucherLine,
  defaultLocation: string,
): ReceiptPartition[] {
  const rows = receiptPartitions(line).map((row) => ({
    ...row,
    // An explicit blank is a pending user choice (for example Add location).
    // Only legacy rows without a location inherit the default.
    location: row.location ?? String(line.receivingLocation || defaultLocation),
  }));
  if (!rows.length)
    return [
      {
        id: `${line.id}:default`,
        colour: String(line.colour || ""),
        size: String(line.size || ""),
        quantity: receiptQuantity(line),
        location: String(line.receivingLocation || defaultLocation),
      },
    ];
  const remainder = round(
    receiptQuantity(line) -
      rows.reduce((sum, row) => sum + number(row.quantity), 0),
  );
  return remainder > 0
    ? [
        ...rows,
        {
          id: `${line.id}:unspecified`,
          colour: "",
          quantity: remainder,
          location: String(line.receivingLocation || defaultLocation),
        },
      ]
    : rows;
}
export function setReceivingQuantity(
  line: VoucherLine,
  value: string,
  defaultLocation: string,
): VoucherLine {
  const rows = receivingAllocations(line, defaultLocation);
  // A single identified variant is unambiguous. Never proportionally invent an M/L split.
  return {
    ...line,
    receiptVariantPlan: receivingVariantPlan(line),
    receivedQty: value,
    ...(rows.length === 1
      ? {
          receiptPartitions: JSON.stringify([
            { ...rows[0], quantity: value === "" ? 0 : Number(value) },
          ]),
        }
      : {}),
  };
}
export function receivingErrors(
  lines: VoucherLine[],
  defaultLocation: string,
  locationIds: readonly string[],
): string[] {
  return lines.flatMap((line) => {
    const received = receiptQuantity(line),
      rows = receivingAllocations(line, defaultLocation),
      errors: string[] = [];
    if (
      !Number.isFinite(received) ||
      received < 0 ||
      received > number(line.qty) ||
      received !== round(received) ||
      (countableGarment(line.unit) && !Number.isInteger(received))
    )
      errors.push(
        `${line.name}: received quantity must be between 0 and ${number(line.qty)}${countableGarment(line.unit) ? " whole pieces" : ""}.`,
      );
    if (
      rows.some(
        (row) =>
          !Number.isFinite(row.quantity) ||
          row.quantity < 0 ||
          row.quantity !== round(row.quantity) ||
          (countableGarment(line.unit) && !Number.isInteger(row.quantity)),
      )
    )
      errors.push(`${line.name}: check location quantities.`);
    if (
      round(rows.reduce((sum, row) => sum + number(row.quantity), 0)) !==
      received
    )
      errors.push(
        `${line.name}: location and variant quantities must equal received quantity.`,
      );
    if (
      rows.some((row) => !locationIds.includes(row.location))
    )
      errors.push(`${line.name}: choose an available receiving location.`);
    if (number(line.heldQty) > 0)
      errors.push(
        `${line.name}: this saved held receipt needs review before continuing; existing held stock is not changed here.`,
      );
    if (
      rows.length > 50 ||
      new Set(rows.map((row) => row.id)).size !== rows.length
    )
      errors.push(`${line.name}: review receipt groups.`);
    const variants = new Set(
      receiptPartitions(line)
        .filter((row) => row.colour || row.size)
        .map((row) => `${row.colour}:${row.size || ""}`),
    );
    if (
      received < number(line.qty) &&
      variants.size > 1 &&
      rows.some((row) => row.quantity > 0 && !row.colour && !row.size)
    )
      errors.push(
        `${line.name}: identify the received colour/size quantities before recording partial stock.`,
      );
    if (line.receiptVariantPlan)
      try {
        const planned = JSON.parse(String(line.receiptVariantPlan));
        if (
          !Array.isArray(planned) ||
          planned.some(
            (row) => !Number.isFinite(row.quantity) || row.quantity < 0,
          ) ||
          round(planned.reduce((sum, row) => sum + row.quantity, 0)) !==
            number(line.qty)
        )
          throw Error();
        for (const key of new Set(
          rows.map((row) => JSON.stringify([row.colour, row.size || ""])),
        )) {
          const [colour, size] = JSON.parse(key),
            actual = rows
              .filter(
                (row) => row.colour === colour && (row.size || "") === size,
              )
              .reduce((sum, row) => sum + number(row.quantity), 0),
            maximum = planned
              .filter(
                (row) => row.colour === colour && (row.size || "") === size,
              )
              .reduce((sum, row) => sum + row.quantity, 0);
          if (round(actual) > round(maximum))
            errors.push(
              `${line.name}: received ${colour} ${size} exceeds its invoiced variant quantity.`,
            );
        }
      } catch {
        errors.push(`${line.name}: review the saved invoiced variant plan.`);
      }
    return errors;
  });
}
export function receivingLocationIds(doc: VoucherDocument): string[] {
  const ids = new Set<string>();
  for (const line of doc.lines) {
    for (const part of receivingAllocations(line, String(doc.h.godown || ""))) {
      if (part.quantity > 0 && part.location) ids.add(part.location);
    }
  }
  return [...ids];
}

export function receiptSummary(doc: VoucherDocument) {
  const units = new Map<string, { received: number; invoiced: number }>();
  for (const line of doc.lines) {
    const unit = String(line.unit || "pcs"),
      value = units.get(unit) || { received: 0, invoiced: 0 };
    value.received = round(value.received + receiptQuantity(line));
    value.invoiced = round(value.invoiced + number(line.qty));
    units.set(unit, value);
  }
  return [...units]
    .map(
      ([unit, value]) =>
        `${value.received} of ${value.invoiced} ${unit} received`,
    )
    .join(" · ");
}

/** Invoiced quantities stay independent from the physical receipt edits. */
export function receiptInvoicedSummary(doc: VoucherDocument) {
  const units = new Map<string, number>();
  for (const line of doc.lines) {
    const unit = String(line.unit || "pcs");
    units.set(unit, round((units.get(unit) || 0) + number(line.qty)));
  }
  return [...units].map(([unit, quantity]) => `${quantity} ${unit}`).join(" + ");
}

export function receiptProgressSummary(doc: VoucherDocument) {
  const units = new Map<string, { received: number; pending: number }>();
  for (const line of doc.lines) {
    const unit = String(line.unit || "pcs"),
      value = units.get(unit) || { received: 0, pending: 0 };
    value.received = round(value.received + receiptQuantity(line));
    value.pending = round(
      value.pending + Math.max(0, number(line.qty) - receiptQuantity(line)),
    );
    units.set(unit, value);
  }
  return [...units]
    .map(([unit, value]) => {
      const suffix = units.size > 1 ? ` ${unit}` : "";
      return `${value.received}${suffix} received${value.pending > 0 ? ` · ${value.pending}${suffix} pending` : ""}`;
    })
    .join(" · ");
}

type InvoicedVariant = Pick<ReceiptPartition, "colour" | "size" | "quantity">;
function invoiceVariantRows(line: VoucherLine): InvoicedVariant[] {
  const saved = line.receiptVariantPlan;
  if (saved) {
    try {
      const rows = JSON.parse(String(saved));
      if (Array.isArray(rows) && rows.every(row => row && typeof row.colour === "string" &&
        (row.size == null || typeof row.size === "string") && Number.isFinite(row.quantity) && row.quantity >= 0)) return rows;
    } catch {
      // The receiving editor reports a malformed saved plan.
    }
  }
  return receiptPartitions(line);
}

/** A size is pending only when both the invoice plan and actual receipt reconcile. */
export function pendingReceiptSummary(line: VoucherLine, received: ReceiptPartition[]) {
  const pending = round(number(line.qty) - receiptQuantity(line));
  if (pending <= 0) return "";
  const totalOnly = `${pending} ${line.unit || "pcs"} pending`;
  const plan = invoiceVariantRows(line);
  if (round(plan.reduce((sum, row) => sum + row.quantity, 0)) !== number(line.qty)) return totalOnly;

  const amounts = new Map<string, {label: string; quantity: number}>();
  for (const row of plan) {
    const key = JSON.stringify([row.colour, row.size || ""]);
    const label = [row.colour, row.size].filter(Boolean).join(" / ");
    const quantity = round((amounts.get(key)?.quantity ?? 0) + row.quantity);
    amounts.set(key, {label, quantity});
  }
  for (const row of received) {
    if (!row.quantity) continue;
    const group = amounts.get(JSON.stringify([row.colour, row.size || ""]));
    if (!group || row.quantity < 0 || row.quantity > group.quantity) return totalOnly;
    group.quantity = round(group.quantity - row.quantity);
  }
  const open = [...amounts.values()].filter(group => group.quantity > 0);
  if (open.some(group => !group.label) || round(open.reduce((sum, group) => sum + group.quantity, 0)) !== pending) return totalOnly;
  return open.map(group => `${group.quantity} ${group.label} pending`).join(" · ");
}

/** Summarise the invoiced variant plan, never infer a partial receipt split. */
export function receiptVariantSummary(line: VoucherLine, format: "summary" | "size-quantities" = "summary") {
  const rows = invoiceVariantRows(line);
  if (!rows.length)
    return [line.colour, line.size].filter(Boolean).join(" · ");
  const colours = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (!row || (!row.colour && !row.size)) continue;
    const sizes = colours.get(row.colour || "") || new Map<string, number>(),
      size = row.size || "";
    sizes.set(size, round((sizes.get(size) || 0) + number(row.quantity)));
    colours.set(row.colour || "", sizes);
  }
  if (format === "size-quantities" && colours.size === 1 && colours.has("")) {
    return [...colours.get("")!].map(([size, quantity]) => `${size} · ${quantity}`).join("    ");
  }
  const count = [...colours.values()].reduce((sum, sizes) => sum + sizes.size, 0);
  return [...colours]
    .map(([colour, sizes]) =>
      [
        colour,
        ...[...sizes].map(([size, quantity]) =>
          count > 1 ? [size, String(quantity)].filter(Boolean).join(" ") : size,
        ),
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join(" / ");
}
