import type { ErpLine, ErpReturn, ErpVoucher } from "./erp/connector";
export type RecordedCreditTax = {
  amount: number; taxable: number; cgst: number; sgst: number; igst: number; utgst: number; roundOff: number; rate: number; hsn: string;
};
const money = (n: number) => Math.round(n * 100) / 100;
/** Allocate only the issued line, never today's catalogue price or a client tax. */
export function returnVoucher(
  original: ErpVoucher,
  line: ErpLine,
  quantity: number,
  total: number,
  id: string,
  date: string,
  sales: boolean,
  issued?: RecordedCreditTax,
): ErpReturn {
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > line.quantity ||
    !Number.isFinite(total) ||
    total <= 0 ||
    (!issued && (original.charges || original.roundOff))
  )
    throw Error(
      "The issued return quantity or invoice adjustments need review.",
    );
  if (issued && (issued.utgst || issued.hsn !== line.hsn || issued.rate !== line.gstPercent ||
    issued.amount !== Math.round(total * 100) ||
    issued.taxable + issued.cgst + issued.sgst + issued.igst + issued.roundOff !== issued.amount))
    throw Error("The return tax snapshot needs review.");
  const taxable = issued ? issued.taxable / 100 : money((line.taxable * quantity) / line.quantity),
    tax = money((taxable * line.gstPercent) / 100);
  const igst = original.igst ? tax : 0,
    cgst = igst ? 0 : money(tax / 2),
    sgst = igst ? 0 : money(tax - cgst);
  if (!issued && Math.abs(total - taxable - tax) > 0.01)
    throw Error(
      "The saved return credit does not match the issued line and GST.",
    );
  return {
    localId: id,
    number: `${sales ? "CN" : "DN"}-${id}`,
    date,
    party: original.party,
    gstRegistration: issued ? original.gstRegistration : undefined,
    lines: [{ ...line, quantity, taxable, rate: taxable / quantity }],
    cgst,
    sgst,
    igst,
    roundOff: money(total - taxable - cgst - sgst - igst),
    total,
    againstNumber: original.number,
    kind: sales ? "sales_return" : "purchase_return",
  };
}
