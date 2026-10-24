import type { ErpLine, ErpReturn, ErpVoucher } from "./erp/connector";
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
): ErpReturn {
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > line.quantity ||
    !Number.isFinite(total) ||
    total <= 0 ||
    original.charges ||
    original.roundOff
  )
    throw Error(
      "The issued return quantity or invoice adjustments need review.",
    );
  const taxable = money((line.taxable * quantity) / line.quantity),
    tax = money((taxable * line.gstPercent) / 100);
  const igst = original.igst ? tax : 0,
    cgst = igst ? 0 : money(tax / 2),
    sgst = igst ? 0 : money(tax - cgst);
  if (Math.abs(total - taxable - tax) > 0.01)
    throw Error(
      "The saved return credit does not match the issued line and GST.",
    );
  return {
    localId: id,
    number: `${sales ? "CN" : "DN"}-${id}`,
    date,
    party: original.party,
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
