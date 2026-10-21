import assert from "node:assert/strict";
import {writeFile,mkdir} from "node:fs/promises";
import {salesInvoicePdf} from "../lib/server/share/sales-invoice";
import type {VisitRecord} from "../lib/threadflo/sales-visit";
async function main(){
 const record={id:"fixture",status:"confirmed",document:{document:{h:{date:"2026-10-20",customer_name:"Fictional customer",mobile:"9876543210",tax_inclusive:true}}},total:126000,paid:10000,returned:0,
 lines:Array.from({length:60},(_,i)=>({id:String(i),quantity:2,total:2100,snapshot:{name:`Fixture long garment description ${"embroidered cotton ".repeat(8)} ${i}`,code:`FIX-${i}`,unit:"pcs",rate:1050,gst:5,disc:0}}))} as unknown as VisitRecord;
 const bytes=await salesInvoicePdf(record,{invoice_number:"FIXTURE-2026-001",subtotal:120000,tax_total:6000,discount_total:0},"http://localhost",{name:"Fictional test shop",gstin:"Fixture only"});
 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 const pdf=await pdfjs.getDocument({data:bytes.slice(),useSystemFonts:true}).promise;
 assert(pdf.numPages>1);
 let all="";
 for(let i=1;i<=pdf.numPages;i++){
   const page=await pdf.getPage(i), content=await page.getTextContent();
   const text=content.items.map((t:any)=>t.str).join(" ");all+=text;
   assert(text.includes("FIXTURE-2026-001"),"Reference on every page");
   for(const item of content.items as any[])if(item.str?.trim())assert(item.transform[5]>=10 && item.transform[5]<=842,"Text inside page");
 }
 for(const expected of ["FIX-0","FIX-59","₹1,26,000.00","₹1,16,000.00","Fictional customer","Fictional test shop"])assert(all.includes(expected),expected);
 await mkdir("/tmp/threadflo-complete-evidence",{recursive:true});
 await writeFile("/tmp/threadflo-complete-evidence/sale-60-lines.pdf",bytes);
 console.log(`PASS: saved values, names/codes, Unicode rupee, ${pdf.numPages} pages, continuation references and text bounds; PDF in /tmp/threadflo-complete-evidence.`);
}
void main();
