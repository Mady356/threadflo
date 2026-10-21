import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { documentFont } from "./job-slip";

export type RecordedSale = { invoice_number: string; subtotal: number; tax_total: number; discount_total: number };
/** Only saved line snapshots and recorded financial values. Never catalogue prices. */
export async function salesInvoicePdf(record: VisitRecord, sale: RecordedSale, origin: string, seller?: {name?:string;legal_name?:string;gstin?:string}) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Variable Inter outlines must be embedded in full; fontkit subsetting drops glyphs in PDF viewers.
  const font = await pdf.embedFont(await documentFont(origin, "/fonts/threadflo/Inter-VariableFont.ttf"));
  const ink = rgb(.1,.1,.18), muted = rgb(.28,.3,.37);
  const width = 595, height = 842, margin = 36;
  let page = pdf.addPage([width,height]), y = height-margin;
  const money = (value: unknown) => `₹${number(value).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const wrap = (value: string, size: number, maxWidth = width-margin*2) => {
    const rows:string[]=[]; let line="";
    for(const word of value.trim().split(/\s+/)) {
      if(line && font.widthOfTextAtSize(`${line} ${word}`,size)>maxWidth) { rows.push(line);line=""; }
      if(font.widthOfTextAtSize(word,size)<=maxWidth) { line=line?`${line} ${word}`:word;continue; }
      // Only unbroken codes need character-level wrapping.
      for(const char of word) {
        if(line && font.widthOfTextAtSize(line+char,size)>maxWidth) {rows.push(line);line="";}
        line+=char;
      }
    }
    if(line) rows.push(line.trim());
    return rows;
  };
  const ensure = (amount:number) => {
    if(y-amount<margin+20) {
      page=pdf.addPage([width,height]);y=height-margin;
      page.drawText(`Sale invoice · ${sale.invoice_number} · continued`,{x:margin,y:y-10,size:10,font,color:muted});y-=28;
    }
  };
  const text = (value:string,size=10) => {
    for(const line of wrap(value,size)) {ensure(size+6);page.drawText(line,{x:margin,y:y-size,size,font,color:ink});y-=size+6;}
  };
  const pair=(label:string,value:string)=>{ensure(20);page.drawText(label,{x:margin,y:y-10,size:10,font,color:muted});page.drawText(value,{x:width-margin-font.widthOfTextAtSize(value,10),y:y-10,size:10,font,color:ink});y-=20;};
  pdf.setTitle(`Sale invoice ${sale.invoice_number}`);
  text("threadflo · Sale invoice",20);
  if(seller) {text(seller.legal_name || seller.name || "Seller not recorded",12);text(`GSTIN: ${seller.gstin || "Not recorded"}`);}
  text(sale.invoice_number,14);
  const h=record.document.document.h;
  text(`Date: ${String(h.date || "Not recorded")}`);
  text(`Customer: ${String(h.customer_name || "Not recorded")}`);
  text(`Phone: ${String(h.mobile || "Not recorded")}`);
  y-=10;
  for(const [index,line] of (record.lines || []).map((line,index)=>[index,line] as const)) {
    const itemHeight=wrap(`Item ${index+1} · ${line.snapshot.name}`,12).length*18
      +wrap(`Code: ${line.snapshot.code || "Not recorded"}`,10).length*16+60;
    ensure(Math.min(itemHeight,height-margin*2-50));
    text(`Item ${index+1} · ${line.snapshot.name}`,12);
    text(`Code: ${line.snapshot.code || "Not recorded"}`);
    text(`${line.quantity} ${line.snapshot.unit || "pcs"} × ${money(line.snapshot.rate)} · ${h.tax_inclusive ? "GST-inclusive" : "GST-exclusive"} unit rate`);
    text(`HSN: ${line.snapshot.hsn || "—"} · GST ${number(line.snapshot.gst)}% · Line discount ${number(line.snapshot.disc)}%`);
    pair("Allocated net amount",money(line.total));
    y-=8;
  }
  ensure(150);
  pair("Recorded taxable subtotal",money(sale.subtotal));
  pair("Recorded GST",money(sale.tax_total));
  pair("Recorded discount",money(sale.discount_total));
  pair("Invoice total (includes charges / rounding)",money(record.total));
  pair("Returns",money(record.returned));
  pair("Payments / credit applied",money(record.paid));
  pair("Balance due",money(number(record.total)-number(record.returned)-number(record.paid)));
  text("Payment amounts are staff-recorded, not provider verification.",8);
  const pages=pdf.getPages();
  pages.forEach((p,i)=>p.drawText(`${sale.invoice_number} · ${i+1}/${pages.length}`,{x:margin,y:18,size:8,font,color:muted}));
  return pdf.save();
}
