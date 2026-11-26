import type { VisitRecord } from "./sales-visit";
import { allocateKeptPaise, invoiceBalance } from "./sales-finance";
import { originalReturnValue } from "./sales-refunds";
export function selectedReturnValue(
  record: VisitRecord | null,
  selected: [string, { quantity: number }][],
) {
  if (!record || !selected.length) return { amount: 0, issue: "" };
  let paise = 0;
  try {
    for (const [id, selection] of selected) {
      const line = record.lines?.find((line) => line.id === id),
        quantity = selection.quantity;
      if (
        !line ||
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        quantity >
          Math.min(line.quantity - line.returned, line.handed - line.returned)
      )
        throw Error(
          "The original return quantity changed. Reload and review it before confirming.",
        );
      const basis = record.remainingLineBasis?.find((row) => row.lineId === id);
      if (record.adjusted) {
        if (!basis)
          throw Error(
            "The corrected remaining invoice value could not be verified. Nothing changed; reload the original invoice.",
          );
        paise += allocateKeptPaise(
          basis.components.amount,
          quantity,
          basis.kept,
        );
      } else
        paise += Math.round(
          originalReturnValue(
            line,
            quantity,
            Boolean(record.document.document.taxSnapshot),
          ) * 100,
        );
    }
    if (!Number.isSafeInteger(paise) || paise < 0)
      throw Error("Review the original remaining return value.");
    return { amount: paise / 100, issue: "" };
  } catch (error) {
    return { amount: 0, issue: (error as Error).message };
  }
}
/** Display a completed return from its immutable event, not from today's
 * already-consumed remaining quantity. Zero is a legitimate physical return. */
export function savedReturnEventValue(record: VisitRecord, event: string) {
  const rows = record.credits?.filter((row) => row.event_id === event);
  if (!rows?.length)
    throw Error(
      "The return event exists, but its saved value could not be verified. Check the original return before retrying.",
    );
  const paise = rows.reduce(
    (sum, row) => sum + Math.round(Number(row.amount) * 100),
    0,
  );
  if (!Number.isSafeInteger(paise) || paise < 0)
    throw Error("The saved return value could not be verified.");
  return paise / 100;
}

export type ReturnFinancialReview = { version: 1; dueBefore: number; returnValue: number; balanceReduction: number; excess: number };
/** Preview only. SQL compares this exact split under the original invoice lock;
 * it does not attest a payout or allocate payment to an arbitrary garment. */
export function returnFinancialAllocation(record: VisitRecord | null, selected: [string, {quantity:number}][]) {
  const physical = selectedReturnValue(record, selected);
  const empty = { amount: physical.amount, excess: physical.amount, balanceReduction: 0, review: undefined as ReturnFinancialReview | undefined, lines: {} as Record<string,{excess:number;balanceReduction:number}>, issue: physical.issue };
  if (!record || !selected.length || physical.issue) return empty;
  try {
    const paise=(amount:unknown)=>{if(typeof amount!=="number"||!Number.isFinite(amount)||amount<0||!Number.isSafeInteger(Math.round(amount*100))||Math.abs(amount*100-Math.round(amount*100))>1e-6)throw Error("The original invoice balance could not be verified. Reload before returning these items.");return Math.round(amount*100);};
    const value=paise(physical.amount),due=paise(invoiceBalance(record));
    if (due>0 && record.returnAllocationVersion!==1) throw Error("Unpaid-balance-first returns need their reviewed database update. Nothing was submitted.");
    if (record.returnAllocationVersion===1 && record.balance_due===undefined) throw Error("The original outstanding balance is unavailable. Reload the invoice before confirming.");
    const reduction=Math.min(due,value),excess=value-reduction;
    const lines: Record<string,{excess:number;balanceReduction:number}>={};
    let cumulative=0,prior=0;
    for(const [id,selection] of [...selected].sort(([a],[b])=>a.localeCompare(b))){
      const amount=paise(selectedReturnValue(record,[[id,selection]]).amount);cumulative+=amount;
      const target=value?Number((BigInt(excess)*BigInt(cumulative)*BigInt(2)+BigInt(value))/(BigInt(2)*BigInt(value))):0;
      lines[id]={excess:(target-prior)/100,balanceReduction:(amount-target+prior)/100};prior=target;
    }
    if(prior!==excess)throw Error("The return allocation changed. Reload the original invoice.");
    return {amount:physical.amount,excess:excess/100,balanceReduction:reduction/100,review:record.returnAllocationVersion===1?{version:1 as const,dueBefore:due/100,returnValue:value/100,balanceReduction:reduction/100,excess:excess/100}:undefined,lines,issue:""};
  } catch(error) { return {...empty,issue:(error as Error).message}; }
}
