import { calculate, number, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate, invoiceTaxSummary, amountInWords } from "./purchase-invoice";
import { shareFilename } from "./purchase-entry";
import {stampPurchasePhoto} from './purchase-share-photo';
import {mapConcurrent} from '@/lib/async-work';

export type PurchaseShareBundle = {
  invoice: File;
  photos: File[];
};
export type LocalSharePhotos = ReadonlyMap<string, Blob | string>;
export function sharePhotoLines(doc: Pick<VoucherDocument, 'lines'>, localPhotos: LocalSharePhotos = new Map()) {
  return doc.lines.map((item, i) => ({item, i})).filter(({item}) => localPhotos.has(item.id) || Boolean(item.photo) || Boolean(item.photoUploadId));
}
// Public immutable font bytes only. Never cache a tenant's invoice or photos globally.
const fontBytes = new Map<string, Promise<ArrayBuffer>>();
export function loadFont(url: string) {
  let pending = fontBytes.get(url);
  if (!pending) {
    pending = fetch(url, {cache: 'force-cache'}).then(r => {
      if (!r.ok) throw Error('Invoice font could not be loaded. Retry sharing.');
      return r.arrayBuffer();
    }).catch(error => { fontBytes.delete(url); throw error; });
    fontBytes.set(url, pending);
  }
  return pending;
}
export async function loadPurchaseSharePhotos(doc: Pick<VoucherDocument, 'lines'>, includeOriginals = true, localPhotos:LocalSharePhotos=new Map(), selectedIds?: readonly string[]): Promise<File[]> {
    let totalBytes = 0;
    let failed = false;
    return mapConcurrent(sharePhotoLines(doc, localPhotos).filter(({item}) => !selectedIds || selectedIds.includes(item.id)), 3, async ({item,i}) => {
      if(failed)throw Error('Photo sharing preparation stopped. Retry sharing; the purchase is unchanged.');
      try {
      const local=localPhotos.get(item.id);
      let blob:Blob;
      if(local instanceof Blob)blob=local;
      else {
      const url = typeof local==='string'?local:String(item.photo || "");
      if (!/^\/api\/(capture\/assets|visual-decomposition\/photos)\//.test(url))
        throw Error(`Item ${i + 1}'s photo is still on the capturing device. Share from that device or retry its upload; do not post again.`);
      const r = await fetch(includeOriginals ? url : `${url}?view=thumbnail`);
      if (!r.ok)
        throw Error(
          `Could not load item ${i + 1}. Retry sharing; do not post again.`,
        );
      blob = await r.blob();
      }
      if (!blob.type.startsWith("image/"))
        throw Error("The item attachment is not an image.");
      totalBytes += blob.size;
      if (totalBytes > 50 * 1024 * 1024) {
        failed = true;
        throw Error(
          "These original photos exceed the 50 MB sharing bundle limit. Download the individual photos below. The posted purchase is unchanged.",
        );
      }
      const role = shareFilename(item.photoRole || "front") || "front";
      return new File(
          [blob],
          `${shareFilename(item.code)}_${role}.${blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg"}`,
          { type: blob.type },
        );
      } catch(error) { failed=true; throw error; }
    });
}

/** Original video bytes. Nothing here transcodes or flattens a video into a document. */
export async function loadPurchaseShareVideos(doc: Pick<VoucherDocument, "lines">, localVideos: LocalSharePhotos = new Map(), selectedIds?: readonly string[]): Promise<File[]> {
  const lines = doc.lines.map((item, i) => ({ item, i })).filter(({ item }) => localVideos.has(item.id) || (typeof item.video === "string" && item.video));
  return mapConcurrent(lines.filter(({ item }) => !selectedIds || selectedIds.includes(item.id)), 2, async ({ item, i }) => {
    const local = localVideos.get(item.id);
    let blob: Blob;
    if (local instanceof Blob) blob = local;
    else {
      const url = String(item.video || "");
      if (!/^\/api\/(capture\/assets|visual-decomposition\/photos)\//.test(url))
        throw Error(`Item ${i + 1}'s video is still on the capturing device. Download it there; the purchase is unchanged.`);
      const response = await fetch(url);
      if (!response.ok) throw Error(`Could not load item ${i + 1}'s video. Retry sharing; the purchase is unchanged.`);
      blob = await response.blob();
    }
    if (!blob.type.startsWith("video/")) throw Error("This attachment is not a video, so it was left out rather than converted.");
    const ext = blob.type === "video/quicktime" ? "mov" : blob.type === "video/webm" ? "webm" : "mp4";
    const role = shareFilename(item.videoRole || "work") || "work";
    return new File([blob], `${shareFilename(item.code)}_${role}.${ext}`, { type: blob.type });
  });
}

export async function preparePurchaseShare(
  doc: VoucherDocument,
  includeOriginals = true,
  localPhotos: LocalSharePhotos = new Map(),
  includePhotos = true,
): Promise<PurchaseShareBundle> {
  // Fontkit's Indic shaping requires the generator runtime in modern browsers.
  await import('regenerator-runtime');
  const [{PDFDocument,rgb,StandardFonts},{default:fontkit}] = await Promise.all([import('pdf-lib'),import('@pdf-lib/fontkit')]);
  const pdf=await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [interBytes,tiroBytes,rawPhotos]=await Promise.all([loadFont('/fonts/threadflo/Inter-VariableFont.ttf'),loadFont('/fonts/threadflo/TiroDevanagariHindi-Regular.ttf'),includePhotos?loadPurchaseSharePhotos(doc,includeOriginals,localPhotos):Promise.resolve([])]);
  const inter=await pdf.embedFont(interBytes),tiro=await pdf.embedFont(tiroBytes),mono=await pdf.embedFont(StandardFonts.Courier);
  const fontFor=(text:string,code=false)=>/[\u0900-\u097f]/.test(text)?tiro:code&&/^[\x20-\x7e]*$/.test(text)?mono:inter;
  const ink=rgb(.055,.055,.11),muted=rgb(.35,.36,.42),lineColor=rgb(.86,.86,.83),light=rgb(.95,.95,.94);
  const margin=26,width=543;
  let page=pdf.addPage([595,842]),y=804;
  const amount=(v:number)=>`₹${v.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  function wrap(value:unknown,maxWidth:number,size=9,code=false){
    const text=String(value??'—').replace(/[\r\n]+/g,' '),font=fontFor(text,code),rows:string[]=[];let row='';
    for(const c of text){if(row&&font.widthOfTextAtSize(row+c,size)>maxWidth){rows.push(row);row='';}row+=c;}if(row)rows.push(row);return rows.length?rows:['—'];
  }
  function ensure(height:number){if(y-height<48){page=pdf.addPage([595,842]);y=804;}}
  function textAt(value:unknown,x:number,top:number,maxWidth:number,size=9,code=false){const text=String(value??'—'),font=fontFor(text,code),rows=wrap(text,maxWidth,size,code);rows.forEach((r,i)=>page.drawText(r,{x,y:top-i*(size+3),size,font,color:ink}));return rows.length*(size+3);}
  function text(value:unknown,size=9){const rows=wrap(value,width,size);for(const r of rows){ensure(size+5);textAt(r,margin,y,width,size);y-=size+4;}}
  function section(title:string){ensure(42);y-=10;page.drawLine({start:{x:margin,y:y+4},end:{x:569,y:y+4},thickness:.5,color:lineColor});text(title,12);y-=4;}
  function fields(entries:Array<[string,unknown]>,columns=2){
    const colWidth=width/columns;
    for(let i=0;i<entries.length;i+=columns){const chunk=entries.slice(i,i+columns),heights=chunk.map(([k,v])=>wrap(`${k}: ${v===undefined||v===''?'—':v}`,colWidth-14,8).length*11);const h=Math.max(...heights)+6;ensure(h);chunk.forEach(([k,v],j)=>textAt(`${k}: ${v===undefined||v===''?'—':v}`,margin+j*colWidth,y,colWidth-14,8));y-=h;}
  }
  text('threadflo',16);text('Purchase invoice',24);
  text(`${doc.h.vchr&&doc.h.vchr!=='Auto on confirmation'?doc.h.vchr:doc.recordId||doc.id} · ${doc.confirmed?'Posted':'Draft'} · ${doc.h.date||''}`,8);
  text("Threadflo purchase record prepared from the supplier invoice.",8);y-=8;
  section('Supplier and receiver');
  fields([['Supplier',doc.h.supplier_name],['Bill to · receiver',doc.h.buyer_name],['Supplier address',doc.h.supplier_address],['Receiver address',doc.h.buyer_address],['Supplier GSTIN',doc.h.supplier_gstin],['Buyer GSTIN',doc.h.buyer_gstin],['Supplier state',doc.h.supplier_state||String(doc.h.supplier_gstin||'').slice(0,2)],['Receiver state',doc.h.buyer_state||String(doc.h.buyer_gstin||'').slice(0,2)],['Supplier phone',doc.h.supplier_phone],['Supplier email',doc.h.supplier_email]]);
  section('Invoice');
  fields([['Supplier invoice no.',doc.h.bill_no],['Invoice date',doc.h.date],['Place of supply',doc.h.pos||doc.h.buyer_state],['Tax treatment',invoiceInterstate(doc)?'IGST':'CGST + SGST'],['Received at',doc.h.received_at_name||doc.h.godown],['Reverse charge',doc.h.reverse?'Yes':'No'],['Payment terms',doc.h.payment_terms],['Payment due',doc.h.due_date],['IRN',doc.h.irn]]);
  section('Items');
  const t=calculate(doc,invoiceInterstate(doc)),widths=[18,34,147,42,32,55,26,26,63],titles=['#','Photo','Item','HSN','Qty','Rate','Disc','GST','Amount'];
  const xs=widths.map((_,i)=>margin+widths.slice(0,i).reduce((a,b)=>a+b,0));
  const tableHeader=()=>{ensure(24);page.drawRectangle({x:margin,y:y-12,width,height:22,color:light});titles.forEach((v,i)=>textAt(v,xs[i]+2,y,widths[i]-4,7));y-=27;};tableHeader();
  const photoByLine=new Map(sharePhotoLines(doc,localPhotos).map(({item},i)=>[item.id,rawPhotos[i]]));
  for(const [i,item] of Array.from(t.lines.entries())){
    const codes=wrap(item.code||'Code pending',143,8,true),description=wrap(`${item.name} · Supplier code: ${item.supplierCode || 'Not provided'}`,143,7),hsn=wrap(item.hsn||'—',38,7),qty=wrap(`${item.qty} ${item.unit||'pcs'}`,28,7);
    const height=Math.max(52,(codes.length*11+description.length*10+8),hsn.length*10+10,qty.length*10+10);
    if(y-height<48){page=pdf.addPage([595,842]);y=804;tableHeader();}
    textAt(i+1,xs[0]+2,y,14,8);
    const photo=photoByLine.get(item.id);
    if(photo){const bitmap=await createImageBitmap(photo);try{const canvas=document.createElement('canvas'),scale=Math.min(160/bitmap.width,160/bitmap.height,1);canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);const embedded=await pdf.embedPng(canvas.toDataURL('image/png')),size=embedded.scaleToFit(28,40);page.drawImage(embedded,{x:xs[1]+2,y:y-size.height+6,width:size.width,height:size.height});}finally{bitmap.close();}}
    const codeHeight=textAt(item.code||'Code pending',xs[2]+2,y,143,8,true);textAt(`${item.name} · Supplier code: ${item.supplierCode || 'Not provided'}`,xs[2]+2,y-codeHeight-2,143,7);
    textAt(item.hsn||'—',xs[3]+2,y,38,7);textAt(`${item.qty} ${item.unit||'pcs'}`,xs[4]+2,y,28,7);
    textAt(amount(number(item.rate)),xs[5]+2,y,51,7);textAt(`${number(item.disc)}%`,xs[6]+2,y,22,7);textAt(`${number(item.gst)}%`,xs[7]+2,y,22,7);textAt(amount(item.taxable),xs[8]+2,y,59,7);
    y-=height;page.drawLine({start:{x:margin,y:y+7},end:{x:569,y:y+7},thickness:.4,color:lineColor});
  }
  const quantities=new Map<string,number>();doc.lines.forEach(l=>quantities.set(String(l.unit||'pcs'),(quantities.get(String(l.unit||'pcs'))||0)+number(l.qty)));
  text(`Total: ${Array.from(quantities,([u,q])=>`${q} ${u}`).join(', ')} · Gross ${amount(t.gross)}`,9);
  section('Transport');fields([['Transporter',doc.h.transporter],['LR no.',doc.h.lr_no],['LR date',doc.h.lr_date],['Parcels',doc.h.parcels],['E-way bill',doc.h.eway],['Freight paid by',doc.h.freight_payer]]);
  ensure(105);section('HSN-wise tax summary');
  fields([['HSN / charge','Taxable · GST rate'],['Tax','IGST · CGST · SGST']]);
  const interstate=invoiceInterstate(doc);
  for(const group of invoiceTaxSummary(doc)){if(y<85){page=pdf.addPage([595,842]);y=804;section('HSN-wise tax summary (continued)');fields([['HSN / charge','Taxable · GST rate'],['Tax','IGST · CGST · SGST']]);}fields([[group.hsn,`${amount(group.taxable)} · ${group.rate.toFixed(2)}%`],['Tax',`${amount(interstate?group.tax:0)} · ${amount(interstate?0:group.tax/2)} · ${amount(interstate?0:group.tax/2)}`]]);}
  fields([['Total taxable',amount(t.taxable)],['Total GST',amount(t.igst+t.cgst+t.sgst)]]);
  text(interstate?'Inter-state supply: IGST applied.':'Intra-state supply: CGST and SGST applied.',8);
  section('Amounts');fields([['Gross value',amount(t.gross)],['Line discounts',amount(t.disc)],['Overall discount',amount(t.overallDiscount)],['Freight and packing',amount(number(doc.h.freight)+number(doc.h.packing))],['Other charges',amount(number(doc.h.other_ch))],['Taxable value',amount(t.taxable)],['IGST',amount(t.igst)],['CGST',amount(t.cgst)],['SGST',amount(t.sgst)],['Round off',amount(t.round)]]);
  ensure(60);text(`Net amount ${amount(t.net)}`,18);text(amountInWords(t.net),9);text(`Payment due: ${doc.h.due_date||'—'}`,9);
  section('Remarks and attachments');text(doc.h.remarks||'—');text(`Attachments: ${rawPhotos.length} item photos${doc.sourceUrl?' · supplier invoice retained in Threadflo':''}`,8);
  section('Signatures');fields([['Prepared by',doc.h.prepared_by||'________________'],['Received by',doc.h.received_by_name||'________________'],['Approved by',doc.h.approved_by_name||'________________']],3);
  const pages=pdf.getPages();pages.forEach((p,i)=>{p.drawText("Generated by Threadflo · Purchase record",{x:margin,y:24,size:7,font:inter,color:muted});p.drawText(`${i+1} / ${pages.length}`,{x:536,y:24,size:7,font:inter,color:muted});});
  const bytes=await pdf.save(),photos=await mapConcurrent(rawPhotos,3,(file,i)=>stampPurchasePhoto(file,sharePhotoLines(doc,localPhotos)[i].item.code));
  return {invoice:new File([new Uint8Array(bytes)],`Threadflo-purchase-${shareFilename(doc.h.bill_no)}.pdf`,{type:'application/pdf'}),photos};
}

export function downloadShareFile(file: File) {
  const url = URL.createObjectURL(file),
    a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function openPurchaseShare(
  bundle: PurchaseShareBundle,
  kind: "all" | "invoice" | "photos",
) {
  const files =
    kind === "all"
      ? [bundle.invoice, ...bundle.photos]
      : kind === "invoice"
        ? [bundle.invoice]
        : bundle.photos;
  if(files.reduce((total,file)=>total+file.size,0)>50*1024*1024)throw Error('The sharing bundle exceeds 50 MB. Download the individual attachments instead.');
  if (!navigator.canShare?.({ files }) || !navigator.share)
    throw Error(
      "This phone cannot share these attachments together. Share the invoice and photos separately, or download them below.",
    );
  await navigator.share({
    files,
    title: "Purchase invoice",
  });
}

/** Per-file fallback has exactly the same stamp as bundled sharing. */
export async function prepareSinglePurchasePhoto(doc:VoucherDocument,lineId:string,localPhotos:LocalSharePhotos=new Map()) {
 const line=doc.lines.find(l=>l.id===lineId);
 if(!line)throw Error('Item photo not found.');
 const [file]=await loadPurchaseSharePhotos({lines:[line]},true,localPhotos);
 if(!file)throw Error('No saved photo for this item.');
 return stampPurchasePhoto(file,line.code);
}
