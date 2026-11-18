import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { salesActor, visitDetails } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { salesInvoicePdf, type RecordedSale } from "@/lib/server/share/sales-invoice";
import { fileSafe } from "@/lib/share/filename";
export const runtime="nodejs";
export async function GET(request:Request, context:{params:Promise<{id:string}>}) {
  try {
    const actor=await salesActor(), {id}=await context.params;
    const record=await visitDetails(actor,id);
    if(record.status!=="confirmed" || !record.sale_id) throw new AuthError("This draft has no issued invoice.",409);
    const {data:sale,error}=await salesDatabase().from("sale_entries").select("invoice_number,subtotal,tax_total,discount_total").eq("id",record.sale_id).eq("business_group_id",actor.businessGroupId).maybeSingle();
    if(error || !sale) throw new AuthError("The saved invoice could not be loaded. Retry without posting again.",503);
    if (record.document.document.taxSnapshot) sale.invoice_number = String(record.document.document.h.issued_invoice_number || sale.invoice_number);
    const {data:seller,error:sellerError}=record.document.document.taxSnapshot ? {data:undefined,error:null} : await salesDatabase().from("company_entities").select("name,legal_name,gstin,address").eq("id",record.company_entity_id).eq("business_group_id",actor.businessGroupId).maybeSingle();
    if(!record.document.document.taxSnapshot && (sellerError || !seller)) throw new AuthError("Seller details could not be loaded. Retry sharing.",503);
    const bytes=await salesInvoicePdf(record,sale as RecordedSale,new URL(request.url).origin,seller ?? undefined);
    const filename=`Sale-${fileSafe(sale.invoice_number)}.pdf`;
    return new NextResponse(new Uint8Array(bytes),{headers:{"content-type":"application/pdf","content-disposition":`inline; filename="${filename}"`,"cache-control":"private, no-store","x-content-type-options":"nosniff","x-threadflo-filename":filename}});
  } catch(e) {return NextResponse.json({error:e instanceof AuthError?e.message:"Could not prepare the invoice. Retry without posting again."},{status:e instanceof AuthError?e.status:503,headers:{"cache-control":"no-store"}});}
}
