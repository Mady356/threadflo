export type ReversalLine = { productId: string; code: string; quantity: number; credit: number; returned: number };
/** Match the saved-value allocation in commit_safe_purchase_return, never OCR values. */
export function purchaseReversalLines(total: number, lines: {product_id:string;quantity:number;line_total:number}[], returns: {product_id:string;quantity:number}[], codes: Record<string,string>): ReversalLine[] {
  const groups=new Map<string,{quantity:number;value:number}>();
  const value=lines.reduce((sum,line)=>sum+Number(line.line_total),0);
  if(!Number.isFinite(total)||total<0||!Number.isFinite(value)||value<=0)throw Error('Saved invoice amounts need review before reversal.');
  for(const line of lines){if(!Number.isFinite(Number(line.quantity))||Number(line.quantity)<=0||!Number.isFinite(Number(line.line_total))||Number(line.line_total)<0)throw Error('Saved invoice lines need review.');const row=groups.get(line.product_id)||{quantity:0,value:0};row.quantity+=Number(line.quantity);row.value+=Number(line.line_total);groups.set(line.product_id,row);}
  return Array.from(groups).map(([productId,row])=>{
    if(!Number.isFinite(row.quantity)||row.quantity<=0)throw Error('Saved quantities need review before reversal.');
    const returned=returns.filter(r=>r.product_id===productId).reduce((sum,r)=>sum+Number(r.quantity),0);
    if(!Number.isFinite(returned)||returned<0)throw Error('Saved returns need review.');
    const quantity=Math.max(0,row.quantity-returned);
    return {productId,code:codes[productId]||productId,quantity,returned,credit:Math.round((total*row.value/value*quantity/row.quantity+Number.EPSILON)*100)/100};
  }).filter(row=>row.quantity>0);
}
