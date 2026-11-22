import { materialRemaining, outstanding, type Job } from "./workspace";
export function receiveEligible(job: Job) {
  return (
    !["draft", "completed", "discarded"].includes(job.status) &&
    (job.receiptMode === "grouped"
      ? job.inputs.some((input) => materialRemaining(input) > 0) || Boolean(job.receiptWorkflowVersion===2&&job.inputs.some(i=>i.used>0)&&job.orderGroups?.some(g=>g.snapshot.items.some(item=>job.outputs.filter(o=>o.orderGroupId===g.id&&o.orderItemId===item.id).reduce((n,o)=>n+o.returned,0)<item.quantity)))
      : outstanding(job).some((output) => output.quantity > 0))
  );
}
/** Slash-separated balances retain input order. They are NOT an aggregate. */
export function receiptBalanceSummary(
  job: Job,
  materials: { inputId: string; unused: number; used: number }[],
) {
  const entries = job.inputs.map((input) => ({
    input,
    balance: materials.find((row) => row.inputId === input.id),
  }));
  if (!entries.length || entries.some((row) => !row.balance))
    return "Review original material balances";
  const units = new Set(entries.map((row) => row.input.unit));
  if (units.size !== 1)
    return entries
      .map(
        ({ input, balance }) =>
          `${input.name}: Came back ${balance!.unused} ${input.unit} · Consumed ${balance!.used} ${input.unit}`,
      )
      .join(" / ");
  const unit = entries[0].input.unit,
    unused = entries.map((row) => row.balance!.unused),
    used = entries.map((row) => row.balance!.used);
  return `Came back ${unused.every((value) => value === 0) ? "0" : unused.join(" / ")}${unused.every((value) => value === 0) ? "" : ` ${unit}`} · Consumed ${used.join(" / ")} ${unit}`;
}
