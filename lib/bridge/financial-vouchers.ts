import type { ErpLine, ErpReturn, ErpVoucher, ErpAdjustment } from "./erp/connector";
export function purchaseAmountVoucher(original: ErpVoucher, record: { id:string; accounting_date:string; total_delta:number; reason:string; tax_snapshot:Record<string,any> }):ErpAdjustment {
  const t=record.tax_snapshot,delta=Number(record.total_delta);
  if(!Number.isFinite(delta)||!delta||delta!==Number(t.total)||Math.abs(delta-Number(t.base)-Number(t.cgst)-Number(t.sgst)-Number(t.igst)-Number(t.other))>0.001)throw Error('The saved correction components need reconciliation.');
  return {localId:record.id,number:`PA-${record.id}`,date:record.accounting_date,party:original.party,againstNumber:original.number,delta,base:Number(t.base),cgst:Number(t.cgst),sgst:Number(t.sgst),igst:Number(t.igst),roundOff:Number(t.other),narration:`Threadflo amount-only correction against ${original.number}: ${record.reason}. No goods moved.`};
}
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
  const igst = issued ? issued.igst / 100 : original.igst ? tax : 0,
    cgst = issued ? issued.cgst / 100 : igst ? 0 : money(tax / 2),
    sgst = issued ? issued.sgst / 100 : igst ? 0 : money(tax - cgst);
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
