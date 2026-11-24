"use client";
import type { ShareAdapter } from "@/components/share/ShareSheet";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {fileSafe} from "../filename";
export function salesVisitShareAdapter(record:VisitRecord):ShareAdapter {
  const reference=record.invoice_number || String(record.document.document.h.issued_invoice_number || "Invoice");
  const itemNumber=(id:string)=>(record.lines || []).findIndex(line=>line.id===id)+1;
  const work=(record.lines || []).filter(l=>l.snapshot.service || l.snapshot.instructions || l.snapshot.measurements);
  const photos=(record.lines || []).filter(l=>typeof l.snapshot.photo === "string" && /^\/api\/(capture\/assets|visual-decomposition\/photos)\//.test(l.snapshot.photo));
  const references=(record.lines || []).filter(l=>typeof l.snapshot.reference === "string" && /^\/api\/sales\/media\?id=[0-9a-f-]{36}$/i.test(l.snapshot.reference));
  return {
    request:{sourceType:"sale",sourceId:record.sale_id || record.id},title:"Share sale",subtitle:[reference,String(record.document.document.h.customer_name || "Customer")],
    options:[
      {id:"pages",intent:"document",kind:"file",label:"Sale invoice pages",detail:"One image per official invoice page",group:"Documents",defaultSelected:true},
      {id:"invoice",intent:"document",kind:"file",label:"Sale invoice (PDF)",detail:"The same invoice for printing",group:"Documents"},
      ...(photos.length?[{id:"photos",intent:"photos" as const,kind:"file" as const,label:"Product photos",group:"Product photos" as const,assets:photos.map(l=>({id:l.id,label:`Item ${itemNumber(l.id)} · ${l.snapshot.code}`}))}]:[]),
      ...(work.length?[{id:"instructions",intent:"summary" as const,kind:"text" as const,label:"Alteration instructions",detail:"Item codes, instructions, measurements and ready-by dates only"}]:[]),
      ...(references.length?[{id:"references",intent:"photos" as const,kind:"file" as const,label:"Alteration references",assets:references.map(l=>({id:l.id,label:`Item ${itemNumber(l.id)} · ${l.snapshot.code}`}))}]:[]),
      {id:"link",intent:"record_link",kind:"link",label:"Threadflo record link",detail:"Requires access to this sale"}
    ],
    async prepare(selection,signal) {
      if(selection.optionId==="link")return {title:reference,files:[],url:`${location.origin}/sales/record-sale?visit=${record.id}`,format:"link"};
      if(selection.optionId==="instructions")return {title:reference,files:[],text:[reference,...work.map(l=>[`Item ${itemNumber(l.id)}: ${l.snapshot.code} · ${l.snapshot.name}`,l.snapshot.service,l.snapshot.instructions,l.snapshot.measurements && `Measurements: ${l.snapshot.measurements}`,l.snapshot.readyDate && `Ready by: ${l.snapshot.readyDate}`].filter(Boolean).join("\n"))].join("\n\n"),format:"text"};
      if(selection.optionId==="references") {
        const files:File[]=[];
        for(const line of references.filter(l=>selection.assetIds.includes(l.id))) {
          const r=await fetch(String(line.snapshot.reference),{signal,cache:"no-store"});
          if(!r.ok)throw Error("A selected alteration reference could not be loaded. Retry sharing.");
          const blob=await r.blob();
          const extension:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf"};
          if(!extension[blob.type])throw Error("Unsupported alteration reference format.");
          files.push(new File([blob],`${fileSafe(reference)}_Item${itemNumber(line.id)}_${fileSafe(line.snapshot.code)}_reference.${extension[blob.type]}`,{type:blob.type}));
        }
        return {title:reference,files,format:"photos"};
      }
      if(selection.optionId==="pages") {
        const r=await fetch(`/api/sales/visits/${record.id}/invoice/pages`,{signal,cache:"no-store"});
        const body=await r.json().catch(()=>({}));
        if(!r.ok)throw Error(body.error || "The saved invoice pages could not be loaded.");
        const files=(body.pages || []).map((page:{name:string;type:string;data:string})=>new File([Uint8Array.from(atob(page.data),c=>c.charCodeAt(0))],page.name,{type:page.type || "image/png"}));
        if(!files.length)throw Error("The saved invoice has no pages.");
        return {title:reference,files,url:`${location.origin}/sales/record-sale?visit=${record.id}`,format:"pages"};
      }
      if(selection.optionId==="photos") {
        const files:File[]=[];
        for(const line of photos.filter(l=>selection.assetIds.includes(l.id))) {
          const r=await fetch(String(line.snapshot.photo),{signal,cache:"no-store"});
          if(!r.ok)throw Error("A selected photo could not be loaded. Retry sharing.");
          const blob=await r.blob();
          if(!blob.type.startsWith("image/"))throw Error("The selected attachment is not an image.");
          const ext=blob.type==="image/png"?"png":blob.type==="image/webp"?"webp":"jpg";
          files.push(new File([blob],`${fileSafe(String(line.snapshot.code || reference))}_${fileSafe(String(line.snapshot.photoRole || "front"))}.${ext}`,{type:blob.type}));
        }
        return {title:reference,files,format:"photos"};
      }
      const r=await fetch(`/api/sales/visits/${record.id}/invoice`,{signal,cache:"no-store"});
      if(!r.ok)throw Error((await r.json().catch(()=>({}))).error || "The saved invoice could not be loaded.");
      return {title:reference,files:[new File([await r.blob()],r.headers.get("x-threadflo-filename") || `Sale-${fileSafe(reference)}.pdf`,{type:"application/pdf"})],format:"pdf"};
    }
  };
}
