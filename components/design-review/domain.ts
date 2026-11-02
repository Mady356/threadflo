import type {
  Adjustment,
  DemoState,
  Item,
  JobIssue,
  JobReceive,
  Party,
  Payment,
  ProductionOrder,
  Purchase,
  Rule,
  Sale,
  SaleLine,
  Custody,
  Instruction,
} from "./types";
export const money = (amount: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);
export const available = (item: Item | undefined, location?: string) =>
  item?.cohorts
    .filter((c) => !location || c.location === location)
    .reduce((n, c) => n + c.qty, 0) ?? 0;
export const nextId = (
  prefix: string,
  records: { id: string }[],
  start = 1047,
) =>
  `${prefix}-${Math.max(start - 1, ...records.map((r) => Number(r.id.split("-").at(-1)) || 0)) + 1}`;
function ensure(test: unknown, message: string): asserts test {
  if (!test) throw new Error(message);
}
const finite = (n: number) => Number.isFinite(n);
const positive = (n: number) => finite(n) && n > 0;
const nonnegative = (n: number) => finite(n) && n >= 0;
const monetary = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function fifo(item: Item, qty: number, location: string) {
  let remaining = qty;
  const result: { cohortId: string; qty: number; price: number | null }[] = [];
  for (const c of [...item.cohorts]
    .filter((c) => c.location === location && c.qty > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const use = Math.min(remaining, c.qty);
    if (use > 0) result.push({ cohortId: c.id, qty: use, price: c.price });
    remaining -= use;
    if (remaining <= 0) break;
  }
  ensure(
    remaining < 0.000001,
    `${item.name}: only ${available(item, location)} ${item.unit} available in ${location}.`,
  );
  return result;
}
export function lineBasis(line: SaleLine) {
  return line.manualRate || !line.allocations
    ? Math.round(line.qty * (line.rate ?? 0))
    : line.allocations.reduce(
        (n, a) => n + Math.round(a.qty * (a.price ?? 0)),
        0,
      );
}
export function calculate(
  lines: SaleLine[],
  billDiscount: number,
  charges: number,
  chargeTax = 5,
) {
  ensure(
    monetary(billDiscount) && monetary(charges),
    "Enter valid discount and charge amounts.",
  );
  ensure(
    nonnegative(chargeTax) && chargeTax <= 100,
    "Review the tax classification of additional charges.",
  );
  const bases = lines.map((l) => {
    ensure(positive(l.qty), "Quantity must be greater than zero.");
    ensure(monetary(l.discount), "Discount must be a positive amount.");
    ensure(nonnegative(l.tax) && l.tax <= 100, "Check the tax rate.");
    const base = lineBasis(l);
    ensure(l.discount <= base, "Line discount exceeds the item amount.");
    return base - l.discount;
  });
  const basis = bases.reduce((a, b) => a + b, 0);
  ensure(billDiscount <= basis, "Bill discount exceeds the item total.");
  const discounts = bases.map((base) =>
    Math.floor((billDiscount * base) / (basis || 1)),
  );
  let remainder = billDiscount - discounts.reduce((n, v) => n + v, 0);
  for (const row of bases
    .map((base, i) => ({
      i,
      fraction: (billDiscount * base) / (basis || 1) - discounts[i],
    }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i)) {
    if (!remainder) break;
    if (discounts[row.i] < bases[row.i]) {
      discounts[row.i]++;
      remainder--;
    }
  }
  const rows = lines.map((line, i) => {
    const discount = discounts[i];
    const gross = bases[i] - discount;
    const taxable = Math.round((gross * 100) / (100 + line.tax));
    return {
      lineId: line.id,
      gross,
      taxable,
      tax: gross - taxable,
      billDiscount: discount,
    };
  });
  const chargeBase = Math.round((charges * 100) / (100 + chargeTax));
  return {
    rows,
    total: basis - billDiscount + charges,
    taxable: rows.reduce((a, r) => a + r.taxable, 0) + chargeBase,
    tax: rows.reduce((a, r) => a + r.tax, 0) + charges - chargeBase,
  };
}
export function previewLines(
  state: DemoState,
  lines: SaleLine[],
  location: string,
) {
  const preview = structuredClone(state);
  return lines.map((l) =>
    l.itemId && l.ownership === "owned"
      ? {
          ...l,
          allocations: take(preview, l.itemId!, l.qty, location),
        }
      : l,
  );
}
function take(state: DemoState, itemId: string, qty: number, location: string) {
  const item = state.items.find((i) => i.id === itemId);
  ensure(item, "Item no longer exists.");
  const allocations = fifo(item, qty, location);
  for (const a of allocations) {
    item.cohorts.find((c) => c.id === a.cohortId)!.qty -= a.qty;
  }
  return allocations;
}
function add(
  state: DemoState,
  itemId: string,
  qty: number,
  location: string,
  origin: string,
  price: number | null,
) {
  ensure(positive(qty), "Receipt quantity must be positive.");
  const item = state.items.find((i) => i.id === itemId);
  ensure(item, "Select an existing fully coded item.");
  if (!item.barcode) item.barcode = `BC-${item.id}`;
  ensure(state.locations.includes(location), "Select a valid godown.");
  item.cohorts.push({
    id: `${origin}-${itemId}-${item.cohorts.length}`,
    origin,
    date: new Date().toISOString(),
    location,
    qty,
    price,
  });
}
export function returnedQty(
  state: DemoState,
  sourceId: string,
  lineId: string,
) {
  return state.adjustments
    .filter((a) => a.sourceId === sourceId && a.kind === "Items returned")
    .flatMap((a) => a.lines)
    .filter((l) => l.lineId === lineId)
    .reduce((n, l) => n + l.qty, 0);
}
/** A return consumes original billed allocations; it never uses today's price. */
export function originalReturnAllocations(
  state: DemoState,
  sale: Sale,
  line: SaleLine,
  qty: number,
) {
  let skipped = returnedQty(state, sale.id, line.id),
    left = qty;
  const source = line.allocations?.length
    ? line.allocations
    : [{ cohortId: "issued-rate", qty: line.qty, price: line.rate }];
  const selected: { qty: number; price: number | null }[] = [];
  for (const a of source) {
    const skip = Math.min(skipped, a.qty);
    skipped -= skip;
    const use = Math.min(left, a.qty - skip);
    if (use > 0) selected.push({ qty: use, price: a.price });
    left -= use;
    if (left <= 0) break;
  }
  return selected;
}
export function returnValue(
  state: DemoState,
  sale: Sale,
  line: SaleLine,
  qty: number,
) {
  if (!qty) return 0;
  const remaining = line.qty - returnedQty(state, sale.id, line.id);
  const parts = originalReturnAllocations(state, sale, line, qty),
    all = originalReturnAllocations(state, sale, line, remaining);
  const value = (parts: { qty: number; price: number | null }[]) =>
    parts.reduce(
      (n, a) =>
        n +
        a.qty *
          (line.manualRate ? (line.rate ?? 0) : (a.price ?? line.rate ?? 0)),
      0,
    );
  const base = calculate(
    sale.lines,
    sale.billDiscount,
    sale.charges,
    sale.chargeTax,
  ).rows.find((r) => r.lineId === line.id)!.gross;
  const previous = state.adjustments
    .filter((a) => a.sourceId === sale.id)
    .flatMap((a) => a.lines)
    .filter((l) => l.lineId === line.id)
    .reduce((n, l) => n + l.amount, 0);
  return Math.round((base - previous) * (value(parts) / (value(all) || 1)));
}
export function remainingOrder(state: DemoState, order: Sale, line: SaleLine) {
  return (
    line.qty -
    (order.cancelled[line.id] || 0) -
    state.sales
      .filter((s) => s.kind === "SI" && s.sourceOrder === order.id)
      .flatMap((s) => s.lines)
      .filter((l) => l.soLineId === line.id)
      .reduce((n, l) => n + l.qty, 0)
  );
}
export function advanceAvailable(state: DemoState, orderId: string) {
  const collected = state.payments
    .filter((p) => p.recordId === orderId && p.kind === "advance")
    .reduce((n, p) => n + p.amount, 0);
  return (
    collected -
    state.sales
      .filter((s) => s.kind === "SI" && s.sourceOrder === orderId)
      .reduce((n, s) => n + s.advanceApplied, 0)
  );
}
export function balance(state: DemoState, sale: Sale) {
  const reductions = state.adjustments
    .filter((a) => a.sourceId === sale.id)
    .reduce((n, a) => n + a.amount, 0);
  const paid =
    state.payments
      .filter((p) => p.recordId === sale.id && p.kind === "receipt")
      .reduce((n, p) => n + p.amount, 0) + sale.advanceApplied;
  return sale.total - reductions - paid;
}
export function codePreview(rule: Rule, values: Record<string, string>) {
  return rule.blocks
    .map((b) =>
      b === "Fixed text" ? rule.custom["Fixed text"] || "" : values[b] || "",
    )
    .join(rule.separator);
}
export type Command =
  | { type: "purchase"; record: Purchase }
  | { type: "purchaseReceive"; id: string; quantities: number[] }
  | {
      type: "sale";
      record: Sale;
      payments: { method: string; amount: number; reference: string }[];
      allowCredit: boolean;
    }
  | { type: "prd"; record: ProductionOrder }
  | { type: "issue"; record: JobIssue }
  | {
      type: "receive";
      record: JobReceive;
      reconcile: {
        lineId: string;
        returned: number;
        used: number;
        waste: number;
      }[];
    }
  | { type: "adjust"; record: Adjustment }
  | { type: "payment"; record: Payment }
  | { type: "party"; record: Party }
  | { type: "item"; record: Item }
  | {
      type: "price";
      itemId: string;
      price: number;
      scope: "all" | "cohort";
      cohortId: string;
    }
  | { type: "rule"; record: Rule }
  | {
      type: "transfer";
      id: string;
      itemId: string;
      from: string;
      to: string;
      qty: number;
    }
  | { type: "custody"; record: Custody }
  | {
      type: "instructions";
      orderId: string;
      lineId: string;
      groups: Instruction[];
    }
  | {
      type: "cancelOrder";
      orderId: string;
      lineId: string;
      qty: number;
      reason: string;
      advanceTreatment: string;
    }
  | { type: "reaction"; session: string; itemId: string; value: number }
  | { type: "business"; record: DemoState["business"] }
  | { type: "bridge"; record: DemoState["bridge"] }
  | { type: "location"; name: string }
  | { type: "media"; records: DemoState["media"] }
  | {
      type: "reference";
      kind: "designers" | "productTypes";
      record: { id: string; name: string; code: string };
    }
  | { type: "courier"; saleId: string; record: NonNullable<Sale["courier"]> }
  | { type: "loss"; itemId: string; qty: number; reason: string }
  | {
      type: "hold";
      itemId: string;
      qty: number;
      location: string;
      release: boolean;
      reason: string;
    };
export function transact(
  input: DemoState,
  key: string,
  command: Command,
): DemoState {
  if (input.ids.includes(key)) return input;
  command = structuredClone(command);
  const state: DemoState = structuredClone(input);
  let recordId = "",
    detail = "",
    action: string = command.type;
  const now = new Date().toISOString();
  const queue = (sourceId: string, kind: string) => {
    if (!state.outbox.some((o) => o.sourceId === sourceId && o.kind === kind))
      state.outbox.push({
        id: `outbox-${sourceId}-${kind}`,
        sourceId,
        kind,
        status: state.bridge.connected ? "Queued" : "Not connected",
        reason: state.bridge.connected
          ? "Waiting for the demonstration Bridge. No live posting."
          : "Connect Threadflo Bridge to configure accounting.",
        company: state.bridge.company,
      });
  };
  switch (command.type) {
    case "reference": {
      const r = command.record;
      ensure(
        r.name.trim() && r.code.trim(),
        "Name and stable code are required.",
      );
      ensure(
        !state[command.kind].some((x) => x.code === r.code && x.id !== r.id),
        "This code is already assigned to another identity.",
      );
      const existing = state[command.kind].find((x) => x.id === r.id);
      if (existing) {
        ensure(
          existing.code === r.code,
          "Existing reference codes stay stable.",
        );
        existing.name = r.name;
      } else state[command.kind].push(r);
      recordId = r.id;
      detail = `${r.name} · ${r.code} · shared identity, no stock created`;
      break;
    }
    case "purchase": {
      const p = command.record;
      ensure(
        !state.purchases.some((x) => x.id === p.id),
        "This purchase is already recorded.",
      );
      ensure(
        !state.purchases.some(
          (x) => x.supplierId === p.supplierId && x.invoiceNo === p.invoiceNo,
        ),
        "Duplicate supplier invoice. Open the original purchase.",
      );
      ensure(
        state.parties.some(
          (party) => party.id === p.supplierId && party.kind === "Suppliers",
        ),
        "Select a supplier.",
      );
      ensure(
        p.invoiceNo.trim() && p.date,
        "Invoice number and date are required.",
      );
      ensure(p.lines.length, "Add at least one invoice line.");
      const purchaseBase = p.lines.reduce(
        (n, l) => n + Math.round(l.billed * l.cost),
        0,
      );
      ensure(
        monetary(p.discount) &&
          p.discount <= purchaseBase &&
          monetary(p.charges),
        "Review purchase discounts and charges.",
      );
      ensure(
        p.lines.every((l) => nonnegative(l.tax) && l.tax <= 100),
        "Review the purchase tax rates.",
      );
      ensure(
        p.total ===
          purchaseBase -
            p.discount +
            p.charges +
            p.lines.reduce(
              (n, l) => n + Math.round((l.billed * l.cost * l.tax) / 100),
              0,
            ),
        "Invoice totals changed. Review before confirming.",
      );
      for (const l of p.lines) {
        ensure(
          positive(l.billed) &&
            nonnegative(l.received) &&
            l.received <= l.billed,
          "Received quantity must be between zero and invoiced quantity.",
        );
        ensure(monetary(l.cost), "Enter a valid purchase rate.");
        const item = state.items.find((i) => i.id === l.itemId);
        ensure(
          item && item.code && !item.code.includes("//"),
          "Resolve the complete item code before confirming.",
        );
        ensure(
          !item.supplier || item.supplier === p.supplierId,
          "The selected item belongs to another supplier design. Review the supplier-scoped item match.",
        );
        ensure(
          l.colours.reduce((n, c) => n + c.qty, 0) <= l.received,
          "Colour quantities exceed received quantity.",
        );
        if (l.received > 0)
          add(
            state,
            l.itemId,
            l.received,
            l.location,
            p.id,
            item.cohorts[0]?.price ?? null,
          );
      }
      state.purchases.push(p);
      queue(p.id, "Purchase");
      recordId = p.id;
      detail = `Supplier bill ${p.invoiceNo}; only received quantities entered stock.`;
      action = "Purchase confirmed";
      break;
    }
    case "purchaseReceive": {
      const p = state.purchases.find((p) => p.id === command.id);
      ensure(p, "Purchase not found.");
      ensure(
        command.quantities.length === p.lines.length,
        "Review each receipt line.",
      );
      command.quantities.forEach((qty, i) => {
        const l = p.lines[i];
        ensure(
          nonnegative(qty) && qty <= l.billed - l.received,
          "Receipt exceeds remaining invoice quantity.",
        );
        if (qty)
          add(
            state,
            l.itemId,
            qty,
            l.location,
            `${p.id}-receipt-${state.revision}`,
            state.items.find((it) => it.id === l.itemId)?.cohorts[0]?.price ??
              null,
          );
        l.received += qty;
      });
      recordId = p.id;
      action = "Remaining goods received";
      detail =
        "Original supplier bill retained; no second accounting bill queued.";
      break;
    }
    case "sale": {
      const s = command.record;
      ensure(!state.sales.some((x) => x.id === s.id), "Already confirmed.");
      ensure(
        s.customer.name.trim() &&
          /^\d{10,15}$/.test(s.customer.phone.replace(/\D/g, "")),
        "Customer name and a valid phone number are required.",
      );
      ensure(s.lines.length, "Add at least one item.");
      ensure(state.locations.includes(s.godown), "Choose one valid godown.");
      const used: Record<string, number> = {};
      const allocationState = structuredClone(state);
      for (const l of s.lines) {
        ensure(positive(l.qty), "Enter a positive quantity.");
        if (s.kind === "SI") {
          ensure(
            l.ownership !== "custom",
            "Bind custom goods to actual received stock before invoicing.",
          );
          ensure(l.hsn.trim(), "Review HSN/SAC before confirming.");
          if (l.itemId && l.ownership === "owned") {
            const item = state.items.find((i) => i.id === l.itemId);
            ensure(item, "Item not found.");
            used[item.id] = (used[item.id] || 0) + l.qty;
            ensure(
              used[item.id] <= available(item, s.godown),
              "Combined invoice quantities exceed available stock.",
            );
            l.allocations = take(allocationState, item.id, l.qty, s.godown);
            if (!l.manualRate)
              ensure(
                l.allocations.every((a) => a.price !== null),
                `${l.name}: oldest receipt has Price pending. Review a transaction rate.`,
              );
          }
          ensure(
            l.rate !== null && monetary(l.rate),
            "Review every invoice rate.",
          );
        }
        if (s.kind === "SO" && l.groups.length)
          ensure(
            Math.abs(l.groups.reduce((n, g) => n + g.qty, 0) - l.qty) < 0.00001,
            "Instruction group quantities must equal the item quantity.",
          );
        if (s.sourceOrder && l.soLineId) {
          const order = state.sales.find(
            (o) => o.id === s.sourceOrder && o.kind === "SO",
          );
          ensure(
            order && order.customerId === s.customerId,
            "Order and customer do not match.",
          );
          const original = order.lines.find((x) => x.id === l.soLineId);
          ensure(
            original && l.qty <= remainingOrder(state, order, original),
            "Quantity exceeds the order remaining to invoice.",
          );
        }
      }
      const totals = calculate(s.lines, s.billDiscount, s.charges, s.chargeTax);
      Object.assign(s, {
        total: totals.total,
        taxable: totals.taxable,
        tax: totals.tax,
      });
      ensure(monetary(s.advanceApplied), "Enter a valid advance allocation.");
      ensure(
        !s.advanceApplied ||
          (s.sourceOrder &&
            s.advanceApplied <= advanceAvailable(state, s.sourceOrder)),
        "Advance exceeds the unused amount on this order.",
      );
      const paid = command.payments.reduce((n, p) => n + p.amount, 0);
      ensure(
        command.payments.every((p) => monetary(p.amount) && p.method),
        "Check all payment amounts and methods.",
      );
      ensure(
        (s.kind === "SO" && s.lines.some((l) => l.rate === null)) ||
          paid + s.advanceApplied <= s.total,
        "Payment and advance exceed the invoice total.",
      );
      if (s.kind === "SI") {
        ensure(
          paid + s.advanceApplied === s.total || command.allowCredit,
          "Record full payment or explicitly permit credit.",
        );
        for (const l of s.lines)
          if (l.itemId && l.ownership === "owned")
            take(state, l.itemId, l.qty, s.godown);
        queue(s.id, "Sales Invoice");
      }
      s.paid = paid;
      s.invoiced = {};
      state.sales.push(s);
      command.payments
        .filter((p) => p.amount > 0)
        .forEach((p, i) =>
          state.payments.push({
            id: `pay-${s.id}-${i}`,
            partyId: s.customerId,
            recordId: s.id,
            amount: p.amount,
            method: p.method,
            reference: p.reference,
            at: now,
            kind: s.kind === "SO" ? "advance" : "receipt",
          }),
        );
      recordId = s.id;
      action = s.kind === "SO" ? "Sales order confirmed" : "Invoice confirmed";
      detail =
        s.kind === "SO"
          ? "No stock reserved or deducted."
          : `${money(s.total)}; stock deducted once from ${s.godown}.`;
      break;
    }
    case "prd": {
      const p = command.record;
      ensure(p.lines.length, "Add at least one planned item.");
      if (p.sourceOrder)
        ensure(
          !state.prds.some((x) => x.sourceOrder === p.sourceOrder),
          "This order already has linked production. Open its existing PRD.",
        );
      ensure(
        p.lines.every((l) => positive(l.qty) && l.name.trim()),
        "Complete planned item names and quantities.",
      );
      state.prds.push(p);
      recordId = p.id;
      action = "Production order created";
      detail = "Plan only; no inventory movement.";
      break;
    }
    case "issue": {
      const j = command.record;
      ensure(
        state.parties.some((p) => p.id === j.workerId && p.kind === "Karigars"),
        "Choose one karigar for this physical handover.",
      );
      ensure(
        j.lines.length && j.prdIds.length,
        "Select a PRD and actual materials to hand over.",
      );
      for (const l of j.lines) {
        ensure(
          j.prdIds.includes(l.prdId) &&
            state.prds.some((p) => p.id === l.prdId),
          "Each source line must belong to a selected PRD.",
        );
        ensure(positive(l.qty), "Send quantities must be positive.");
        if (l.sourceType === "item") take(state, l.sourceId, l.qty, l.location);
        else if (l.sourceType === "wip") {
          const w = state.wip.find((w) => w.id === l.sourceId);
          ensure(
            w && w.location === l.location && w.qty >= l.qty,
            "WIP is not available at this location.",
          );
          w.qty -= l.qty;
        } else {
          const c = state.custody.find((c) => c.id === l.sourceId);
          ensure(
            c && c.location === l.location && c.qty >= l.qty,
            "Customer custody is not available at this location.",
          );
          c.qty -= l.qty;
        }
      }
      state.issues.push(j);
      recordId = j.id;
      action = "Job issue confirmed";
      detail = "One physical handover; no sale or payment.";
      break;
    }
    case "receive": {
      const r = command.record,
        j = state.issues.find((j) => j.id === r.issueId);
      ensure(j, "Select the originating Job Issue.");
      ensure(
        command.reconcile.some((l) => l.returned + l.used + l.waste > 0) ||
          r.outputs.length,
        "Record a return, usage or received output.",
      );
      for (const row of command.reconcile) {
        const l = j.lines.find((l) => l.id === row.lineId);
        ensure(l, "Source line no longer exists.");
        ensure(
          [row.returned, row.used, row.waste].every(nonnegative),
          "Enter valid reconciliation quantities.",
        );
        ensure(
          row.returned + row.used + row.waste <=
            l.qty - l.returned - l.used - l.waste,
          "Returned, used and waste exceed outstanding source quantity.",
        );
        l.returned += row.returned;
        l.used += row.used;
        l.waste += row.waste;
        if (row.returned > 0) {
          if (l.sourceType === "item")
            add(
              state,
              l.sourceId,
              row.returned,
              l.location,
              r.id,
              state.items.find((i) => i.id === l.sourceId)?.cohorts[0]?.price ??
                null,
            );
          else if (l.sourceType === "custody") {
            const c = state.custody.find((c) => c.id === l.sourceId)!;
            c.qty += row.returned;
            c.location = l.location;
          } else {
            const w = state.wip.find((w) => w.id === l.sourceId)!;
            w.qty += row.returned;
            w.location = l.location;
          }
        }
      }
      for (const out of r.outputs) {
        ensure(
          j.prdIds.includes(out.prdId) && positive(out.qty),
          "Link output to the original PRD and enter a positive quantity.",
        );
        const p = state.prds.find((p) => p.id === out.prdId)!;
        ensure(
          p.lines.some((l) => l.ownership !== "customer"),
          "Customer-owned garments return as custody, never owned finished stock.",
        );
        if (out.stage === "Finished") {
          ensure(
            out.itemId,
            "Choose a fully coded existing variant or save it with zero stock first.",
          );
          add(
            state,
            out.itemId,
            out.qty,
            out.location,
            r.id,
            state.items.find((i) => i.id === out.itemId)?.cohorts[0]?.price ??
              null,
          );
        } else state.wip.push(out);
      }
      state.receives.push(r);
      recordId = r.id;
      action = "Job receive confirmed";
      detail = `Linked to ${j.id}; outputs entered once, unreconciled material remains outstanding.`;
      break;
    }
    case "adjust": {
      const a = command.record;
      ensure(
        !state.adjustments.some((x) => x.id === a.id),
        "This adjustment is already recorded.",
      );
      ensure(a.reason.trim(), "Enter a reason for the adjustment.");
      ensure(
        Number.isSafeInteger(a.amount) &&
          (a.kind === "Items returned" ? a.amount >= 0 : a.amount !== 0),
        "Enter a valid nonzero adjustment amount.",
      );
      const sale = state.sales.find(
          (s) => s.id === a.sourceId && s.kind === "SI",
        ),
        purchase = state.purchases.find((p) => p.id === a.sourceId);
      ensure(
        sale || purchase,
        "Open the originating recorded invoice or purchase.",
      );
      const prior = state.adjustments
        .filter((x) => x.sourceId === a.sourceId)
        .reduce((n, x) => n + x.amount, 0);
      ensure(
        a.amount <= (sale?.total ?? purchase!.total) - prior,
        "Adjustment exceeds the remaining source value.",
      );
      ensure(
        a.lines.length &&
          a.lines.every(
            (l) =>
              Number.isSafeInteger(l.amount) &&
              (a.kind === "Items returned"
                ? l.amount >= 0
                : Math.sign(l.amount) === Math.sign(a.amount)),
          ),
        "Select an original line and review the adjustment value.",
      );
      ensure(
        a.lines.reduce((n, l) => n + l.amount, 0) === a.amount,
        "Adjustment line values must match the total.",
      );
      for (const line of a.lines) {
        const sourceLine = sale?.lines.find((l) => l.id === line.lineId);
        const purchaseLine = purchase?.lines.find(
          (l) => l.itemId === line.lineId,
        );
        ensure(
          sourceLine || purchaseLine,
          "Select the original item or service line.",
        );
        const base = sourceLine
          ? calculate(
              sale!.lines,
              sale!.billDiscount,
              sale!.charges,
              sale!.chargeTax,
            ).rows.find((r) => r.lineId === line.lineId)!.gross
          : Math.round(
              purchaseLine!.billed *
                purchaseLine!.cost *
                (1 + purchaseLine!.tax / 100),
            );
        const used = state.adjustments
          .filter((x) => x.sourceId === a.sourceId)
          .flatMap((x) => x.lines)
          .filter((l) => l.lineId === line.lineId)
          .reduce((n, l) => n + l.amount, 0);
        ensure(
          line.amount <= base - used,
          "Adjustment exceeds this line’s remaining adjusted amount.",
        );
      }
      if (a.kind === "Items returned") {
        ensure(
          a.lines.length && a.lines.some((l) => l.qty > 0),
          "Select a return quantity.",
        );
        for (const l of a.lines) {
          ensure(nonnegative(l.qty), "Return quantity must be positive.");
          if (!l.qty) continue;
          const source = sale?.lines.find((x) => x.id === l.lineId);
          const purchaseLine = purchase?.lines.find(
            (x) => x.itemId === l.lineId,
          );
          const limit = source?.qty ?? purchaseLine?.received ?? 0;
          ensure(
            l.qty <= limit - returnedQty(state, a.sourceId, l.lineId),
            "Return exceeds the remaining original quantity.",
          );
          if (sale) {
            ensure(
              source && source.ownership === "owned" && source.itemId,
              "Service and customer-owned lines cannot restock garments.",
            );
            ensure(
              l.amount <= returnValue(state, sale, source, l.qty),
              "Return value exceeds the remaining original billed allocations for this quantity.",
            );
            for (const part of originalReturnAllocations(
              state,
              sale,
              source,
              l.qty,
            ))
              add(state, source.itemId, part.qty, a.location, a.id, part.price);
          } else if (purchaseLine)
            take(state, purchaseLine.itemId, l.qty, a.location);
        }
      }
      state.adjustments.push(a);
      queue(a.id, a.kind);
      recordId = a.sourceId;
      action = a.kind;
      detail = `${a.id} · ${money(a.amount)} · ${a.reason}${a.kind === "Amount correction" ? " · no stock movement" : ""}`;
      break;
    }
    case "payment": {
      const p = command.record;
      ensure(
        monetary(p.amount) && p.amount > 0,
        "Enter a valid payment amount.",
      );
      const s = state.sales.find((s) => s.id === p.recordId);
      if (p.kind === "receipt")
        ensure(
          s && p.amount <= Math.max(0, balance(state, s)),
          "Payment exceeds the outstanding balance.",
        );
      state.payments.push(p);
      queue(p.id, p.kind);
      recordId = p.recordId;
      action = "Payment recorded";
      detail = `${money(p.amount)} · ${p.method} · employee recorded, not processed`;
      break;
    }
    case "party": {
      const p = command.record;
      ensure(
        p.name.trim() && /^\d{10,15}$/.test(p.phone.replace(/\D/g, "")),
        "Name and valid phone are required.",
      );
      const old = state.parties.find((x) => x.id === p.id);
      if (old) Object.assign(old, { ...p, code: old.code });
      else state.parties.push(p);
      recordId = p.id;
      detail = "Shared master; issued document snapshots preserved.";
      break;
    }
    case "item": {
      const item = command.record;
      ensure(
        item.name.trim() &&
          item.code.trim() &&
          !item.code.includes("//") &&
          !/^(NEW|AUTO|UNKNOWN)$/i.test(item.code),
        "Complete the required code fields before saving.",
      );
      ensure(
        !state.items.some((i) => i.code === item.code && i.id !== item.id),
        "This code already identifies another variant. Select the existing item or correct the rule.",
      );
      const old = state.items.find((x) => x.id === item.id);
      if (old) {
        ensure(
          old.code === item.code,
          "Recoding requires a separately reviewed alias/history operation.",
        );
        Object.assign(old, { ...item, cohorts: old.cohorts });
      } else state.items.push({ ...item, cohorts: [] });
      recordId = item.id;
      action = "Item saved";
      detail = "Master only; zero stock added.";
      break;
    }
    case "price": {
      const item = state.items.find((i) => i.id === command.itemId);
      ensure(
        item && monetary(command.price),
        "Select an item and valid price.",
      );
      const selected = item.cohorts.filter(
        (c) =>
          c.qty > 0 && (command.scope === "all" || c.id === command.cohortId),
      );
      ensure(selected.length, "Select an unsold receipt cohort.");
      const before = selected
        .map(
          (c) =>
            `${c.qty} at ${c.price === null ? "Price pending" : money(c.price)}`,
        )
        .join(", ");
      selected.forEach((c) => (c.price = command.price));
      recordId = item.id;
      action = "Preset price changed";
      detail = `${before} → ${money(command.price)} · ${command.scope === "all" ? "all unsold" : "selected receipt"}; issued invoices unchanged.`;
      break;
    }
    case "rule": {
      ensure(
        command.record.blocks.length &&
          command.record.blocks.every((b) => b.trim()),
        "Add at least one valid code block.",
      );
      ensure(
        new Set(command.record.blocks).size === command.record.blocks.length,
        "A field can appear only once in a rule.",
      );
      const old = state.rules.find((r) => r.group === command.record.group)!;
      Object.assign(old, { ...command.record, version: old.version + 1 });
      recordId = "codes";
      detail = "New designs only; saved codes and aliases preserved.";
      break;
    }
    case "transfer": {
      ensure(
        command.from !== command.to && state.locations.includes(command.to),
        "Choose different valid locations.",
      );
      ensure(positive(command.qty), "Enter a positive quantity.");
      const allocations = take(
        state,
        command.itemId,
        command.qty,
        command.from,
      );
      allocations.forEach((a) => {
        const item = state.items.find((i) => i.id === command.itemId)!;
        const original = item.cohorts.find((c) => c.id === a.cohortId)!;
        item.cohorts.push({
          ...original,
          id: `${command.id}-${a.cohortId}`,
          qty: a.qty,
          location: command.to,
        });
      });
      state.transfers.push(command);
      recordId = command.id;
      action = "Godown transfer confirmed";
      detail = `${command.qty} · ${command.from} → ${command.to} · original receipt prices preserved`;
      break;
    }
    case "custody": {
      ensure(
        positive(command.record.qty) && command.record.name.trim(),
        "Describe the actual garment and intake quantity.",
      );
      state.custody.push(command.record);
      recordId = command.record.orderId;
      action = "Customer garment received";
      detail = `${command.record.id} · custody only, zero owned stock`;
      break;
    }
    case "instructions": {
      const order = state.sales.find(
        (s) => s.id === command.orderId && s.kind === "SO",
      );
      const line = order?.lines.find((l) => l.id === command.lineId);
      ensure(line, "Order line not found.");
      ensure(
        command.groups.reduce((n, g) => n + g.qty, 0) === line.qty,
        "Instruction quantities must equal the ordered quantity.",
      );
      line.groups = command.groups;
      recordId = order!.id;
      action = "Instructions revised";
      detail = "Earlier revisions and issued handover instructions retained.";
      break;
    }
    case "cancelOrder": {
      const order = state.sales.find(
        (s) => s.id === command.orderId && s.kind === "SO",
      );
      const line = order?.lines.find((l) => l.id === command.lineId);
      ensure(
        order &&
          line &&
          positive(command.qty) &&
          command.qty <= remainingOrder(state, order, line),
        "Cancel only outstanding uninvoiced quantities.",
      );
      ensure(
        command.reason.trim() && command.advanceTreatment,
        "Record the reason and advance treatment.",
      );
      order.cancelled[line.id] = (order.cancelled[line.id] || 0) + command.qty;
      recordId = order.id;
      action = "Outstanding order quantity cancelled";
      detail = `${command.qty} · ${command.reason} · advance: ${command.advanceTreatment}; linked production requires review.`;
      break;
    }
    case "reaction":
      state.reactions.push({
        session: command.session,
        itemId: command.itemId,
        value: command.value,
        at: now,
      });
      recordId = command.itemId;
      detail = "Anonymous session feedback only; no sale or stock movement.";
      break;
    case "business":
      state.business = command.record;
      recordId = "business";
      detail = "Defaults updated; issued snapshots unchanged.";
      break;
    case "bridge":
      state.bridge = command.record;
      recordId = "bridge";
      detail = "Local demonstration connection only; no external request.";
      break;
    case "location":
      ensure(
        command.name.trim() && !state.locations.includes(command.name.trim()),
        "Enter a unique location name.",
      );
      state.locations.push(command.name.trim());
      recordId = command.name;
      detail = "Location created; zero stock added.";
      break;
    case "media":
      state.media.push(...command.records);
      recordId = "media";
      detail = "Original files stored in this browser.";
      break;
    case "courier": {
      const s = state.sales.find(
        (s) => s.id === command.saleId && s.kind === "SI",
      );
      ensure(s, "Invoice not found.");
      s.courier = command.record;
      recordId = s.id;
      action = "Courier metadata added";
      detail = "Transport references updated; financial snapshot unchanged.";
      break;
    }
    case "hold": {
      const i = state.items.find((i) => i.id === command.itemId);
      ensure(
        i && positive(command.qty) && command.reason.trim(),
        "Select quantity and provide a reason.",
      );
      if (command.release) {
        ensure(command.qty <= i.held, "Release exceeds held quantity.");
        ensure(
          (i.heldCohorts ?? [])
            .filter((c) => c.location === command.location)
            .reduce((n, c) => n + c.qty, 0) >= command.qty,
          "Held quantity is not available in this godown.",
        );
        i.held -= command.qty;
        let remaining = command.qty;
        for (const c of i.heldCohorts ?? []) {
          if (c.location !== command.location || !remaining) continue;
          const used = Math.min(remaining, c.qty);
          if (used) i.cohorts.push({ ...c, id: `${key}-${c.id}`, qty: used });
          c.qty -= used;
          remaining -= used;
        }
      } else {
        const allocations = take(state, i.id, command.qty, command.location);
        i.heldCohorts ??= [];
        for (const a of allocations) {
          const original = i.cohorts.find((c) => c.id === a.cohortId)!;
          i.heldCohorts.push({
            ...original,
            id: `${key}-${original.id}`,
            qty: a.qty,
          });
        }
        i.held += command.qty;
      }
      recordId = i.id;
      action = command.release
        ? "Shortage hold released"
        : "Shortage hold created";
      detail = `${command.qty} · ${command.reason}`;
      break;
    }
    case "loss": {
      const i = state.items.find((i) => i.id === command.itemId);
      ensure(
        i &&
          positive(command.qty) &&
          command.qty <= i.held &&
          command.reason.trim(),
        "Confirm a held quantity and provide a loss reason.",
      );
      i.held -= command.qty;
      let left = command.qty;
      for (const c of i.heldCohorts ?? []) {
        const used = Math.min(left, c.qty);
        c.qty -= used;
        left -= used;
        if (!left) break;
      }
      recordId = i.id;
      action = "Held shortage confirmed as loss";
      detail = `${command.qty} ${i.unit} · ${command.reason} · no fabricated piece identity`;
      break;
    }
  }
  state.ids.push(key);
  state.revision++;
  state.audit.unshift({
    id: `audit-${key}`,
    at: now,
    actor: "Meera · demo staff",
    recordId,
    action,
    detail,
  });
  return state;
}
