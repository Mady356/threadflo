import type { AmendmentPiece } from "./amendments";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { materialRemaining, type Job, type Material } from "./workspace";

/** What staff see when Job Receive opens. Suggestions only: nothing is
 * recorded until Confirm, and the server checks every quantity again. */
export type Allocation = { location: string; quantity: string };
export type MaterialEdit = {
  inputId: string;
  used: string;
  unused: string;
  allocations: Allocation[];
  lost?: string;
  lossReason?: string;
  lossNote?: string;
  /** Staff typed the used quantity, so it no longer follows what was received. */
  touched?: boolean;
};
export type OutputEdit = {
  id: string;
  orderGroupId: string;
  orderItemId: string;
  name: string;
  productId: string;
  colour?: string;
  size?: string;
  unit: string;
  quantity: string;
  stage: "finished" | "wip";
  photo?: string;
  allocations: Allocation[];
  /** Expected on this job; absent for an item staff added. */
  expected?: number;
  touched?: boolean;
};
export type ReceiptEdit = {
  materials: MaterialEdit[];
  outputs: OutputEdit[];
  quote?: { rate: number; basis: "accepted" | "fixed"; note?: string };
};
const rounded = (n: number) => Math.round(n * 1000) / 1000;
const pieces = (unit: string) => quantityUnit(unit) === "pcs";
const number = (value: string | undefined) => {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
};
const forItem = (job: Job, output: Pick<OutputEdit, "orderGroupId" | "orderItemId">) =>
  job.inputs.filter((input) => input.orderGroupId === output.orderGroupId && input.orderItemId === output.orderItemId);

/** Planned items this job can still bring back. A job holding material for 6 of
 * 10 planned kurtas expects 6, not 10. */
export function expectedOutputs(job: Job) {
  return (job.orderGroups || []).flatMap((group) =>
    group.snapshot.items.flatMap((item) => {
      const inputs = forItem(job, { orderGroupId: group.id, orderItemId: item.id });
      if (!inputs.length) return [];
      const received = job.outputs
        .filter((row) => row.orderGroupId === group.id && row.orderItemId === item.id)
        .reduce((sum, row) => sum + row.returned, 0);
      const planned = rounded(item.quantity - received);
      const held = inputs.filter((input) => quantityUnit(input.unit) === quantityUnit(item.unit)).map(materialRemaining).filter((n) => n > 0);
      const active = inputs.some((input) => materialRemaining(input) > 0);
      const expected = held.length ? Math.min(planned, ...held) : active ? planned : 0;
      return expected > 0 ? [{ group, item, expected }] : [];
    }),
  );
}
export function receiptEdit(job: Job, declinedPieces?: AmendmentPiece[]): ReceiptEdit {
  const returning = new Set((declinedPieces || []).flatMap((piece) =>
    job.inputs.filter((row) => row.stockId === piece.stockId && row.orderItemId === piece.itemId && pieces(row.unit) && materialRemaining(row) === 1)
      .map((row) => row.id)));
  const edit: ReceiptEdit = {
    materials: job.inputs.map((input) => {
      const back = returning.has(input.id) ? "1" : "0";
      return { inputId: input.id, used: "0", unused: back, allocations: [{ location: job.source, quantity: back }] };
    }),
    outputs: declinedPieces ? [] : expectedOutputs(job).map(({ group, item, expected }) => ({
      id: crypto.randomUUID(),
      orderGroupId: group.id,
      orderItemId: item.id,
      name: item.description,
      // An order planned against the same item that was given out does not say what it became, so staff choose it.
      productId: item.productId && !job.inputs.some((input) => input.productId === item.productId) ? item.productId : "",
      unit: item.unit,
      quantity: String(expected),
      stage: "finished" as const,
      allocations: [{ location: job.source, quantity: String(expected) }],
      expected,
    })),
  };
  if (!declinedPieces) followMaterials(job, edit);
  return edit;
}
/** Used material follows the received pieces until staff type their own number.
 * Metres are never guessed for a part delivery: the field is left empty. */
export function followMaterials(job: Job, edit: ReceiptEdit) {
  for (const input of job.inputs) {
    const row = edit.materials.find((line) => line.inputId === input.id);
    if (!row || row.touched) continue;
    const outputs = edit.outputs.filter((line) => line.orderGroupId === input.orderGroupId && line.orderItemId === input.orderItemId);
    const received = outputs.reduce((sum, line) => sum + number(line.quantity), 0);
    const expected = outputs.reduce((sum, line) => sum + (line.expected || 0), 0);
    const held = materialRemaining(input);
    const free = Math.max(0, rounded(held - number(row.unused) - number(row.lost)));
    if (received <= 0) row.used = "0";
    else if (pieces(input.unit) && expected > 0 && held % expected === 0) row.used = String(Math.min(free, received * (held / expected)));
    else if (expected > 0 && received >= expected) row.used = String(free);
    else row.used = held > 0 ? "" : "0";
  }
}
/** Material that came back or was lost cannot also have become a finished piece. */
export function outputsFitMaterial(job: Job, edit: ReceiptEdit, input: Material) {
  const row = edit.materials.find((line) => line.inputId === input.id);
  const outputs = edit.outputs.filter((line) => line.orderGroupId === input.orderGroupId && line.orderItemId === input.orderItemId && line.expected);
  if (!row || !pieces(input.unit) || outputs.length !== 1 || outputs[0].touched) return;
  const [line] = outputs, held = materialRemaining(input);
  if (!line.expected || held !== line.expected || line.allocations.length > 1) return;
  line.quantity = String(Math.max(0, Math.min(line.expected, held - number(row.unused) - number(row.lost))));
  line.allocations[0].quantity = line.quantity;
}
