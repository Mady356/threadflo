import sharp from 'sharp';
import {captureDB,captureCheck,captureAsset,sourceBytes} from './smart-capture';
import {workerActor} from './garment-capture';
import {enqueueGarment,type GarmentJob} from './garment-queue';
import type {WorkerContext} from './garment-worker';
import type {OperationalActor} from './operational/authz';
import {documentExtractionService,type VisionUsage,type VisionFile} from './vision-provider';
import {inspectCapturePDF} from './capture-pdf';
import {readPdfText,invoiceText} from './pdf-text';
import {invoiceToPurchaseFields} from '@/lib/intelligence/ocr-contract';
import {EVIDENCE_BUCKET} from './vision-storage';
import type {Invoice} from '@/lib/vision/contracts';
import {mapConcurrent} from '@/lib/async-work';

export async function enqueueInvoice(a:OperationalActor,row:any){return enqueueGarment({businessId:a.businessId,captureRunId:row.id,key:`${row.input_key}:invoice-worker-v1`,payload:{kind:'invoice',businessId:a.businessId,userId:a.userId,captureId:row.id,manifest:row.asset_manifest,scope:row.reread_scope||'all'}});}
export type InvoiceCheckpoint={invoice?:Invoice;usage?:VisionUsage|null;result?:Record<string,unknown>;source?:'pdf_text'|'pdf_visual'|'images'};
/** Injectable I/O for local regression; production always uses authenticated stored sources. */
export async function executeInvoice(job:GarmentJob,ctx:WorkerContext,load:()=>Promise<VisionFile[]>,extract=documentExtractionService.extract){
 const output:InvoiceCheckpoint=job.output||{},stages:any[]=[];let seq=0;
 const publish=async(id:string,status='processing')=>{ctx.signal.throwIfAborted();const at=new Date().toISOString();for(const stage of stages)if(stage.status==='processing'){stage.status='ready';stage.finished_at=at;}stages.push({id,status:status==='processing'?'processing':'ready',at});await ctx.publish(`${job.claim_token}:${seq++}:${id}`,{status,stages,output});};
 await publish('sources_saved');
 if(!output.invoice){const files=await load();output.source=files.some(f=>f.mime==='text/plain')?'pdf_text':files.some(f=>f.mime==='application/pdf')?'pdf_visual':'images';await publish('pages_prepared');await publish('extracting');
  output.invoice=await extract(files,usage=>{output.usage=usage;},ctx.signal);
  // Checkpoint successful extraction before mapping/validation/publication retries.
  await publish('extraction_saved');
 }
 await publish('validating');
 const result={...invoiceToPurchaseFields(output.invoice,job.capture_run_id!),status:'extracted',extraction_source:output.source||null,confidence:output.invoice.confidence.overall,page_assets:job.job_input.manifest.map((p:any)=>p.id),source_manifest:job.job_input.manifest,reread_scope:job.job_input.scope||'all'};
 output.result=job.job_input.scope==='transport'?Object.fromEntries(Object.entries(result).filter(([key])=>['document_reference','status','transport','lr_no','lr_date','vehicle','eway','parcels','weight','source_manifest','page_assets','reread_scope'].includes(key))):result;
 await publish('suggestions_ready','needs_review');
}
/** The manifest decides the source: its recorded document_scan, or the original when none
 * was recorded. A recorded derivative that has disappeared is never replaced by another. */
export function invoiceSource(m:{id:string;scan?:string|null},metadata:{derivatives:{derivative_id:string;purpose:string;file:{storage_key:string}}[]}){
 if(!m.scan)return null;
 const derivative=metadata.derivatives.find(d=>d.derivative_id===m.scan&&d.purpose==='document_scan');
 if(!derivative)throw Error('sources_changed');
 return derivative;
}
export async function runInvoice(job:GarmentJob,ctx:WorkerContext){
 await executeInvoice(job,ctx,async()=>{
  const actor=await workerActor(job);const row=captureCheck(await captureDB().from('capture_runs').select('*').eq('id',job.capture_run_id).eq('business_id',actor.businessId).single());
  return mapConcurrent(row.asset_manifest as {id:string;scan?:string}[],2,async(m,index):Promise<VisionFile>=>{ctx.signal.throwIfAborted();const asset=await captureAsset(actor,m.id);
   const derivative=invoiceSource(m,asset.metadata);let bytes:Buffer;
   console.info('[invoice-worker]',{run:job.capture_run_id,page:index+1,asset:m.id,source:derivative?'document_scan':'original',derivative:derivative?.derivative_id||null});
   if(derivative){const stored=await captureDB().storage.from(EVIDENCE_BUCKET).download(derivative.file.storage_key);if(stored.error||!stored.data)throw Error('source_download_failed');bytes=Buffer.from(await stored.data.arrayBuffer());}
   else bytes=await sourceBytes(actor,asset);
   if(asset.expected_mime==='application/pdf')return pdfInvoiceSource(bytes,job.capture_run_id!,index);
   bytes=await sharp(bytes,{limitInputPixels:60_000_000}).rotate().resize({width:2800,height:2800,fit:'inside',withoutEnlargement:true}).jpeg({quality:97}).toBuffer();
   return {name:`page-${index+1}.jpg`,mime:'image/jpeg',bytes};
  });
 });
}
/** Digitally generated PDF: its native text layer, not the file. Scanned, mixed or unreliable text: the original PDF, as before. */
export async function pdfInvoiceSource(bytes:Buffer,run:string,index=0):Promise<VisionFile>{
 await inspectCapturePDF(bytes);
 const layer=await readPdfText(bytes);console.info('[invoice-worker]',{run,pdf_text:layer?.reason||'unreadable_text_layer'});
 if(layer?.mode==='text')return {name:'invoice-text.txt',mime:'text/plain',bytes:Buffer.from(invoiceText(layer))};
 return {name:`page-${index+1}.pdf`,mime:'application/pdf',bytes};
}
