import {captureDB,captureCheck} from './smart-capture';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import {documentFor} from './vision-storage';

/** Posting gate is server-authoritative; local UI flags cannot prove durability. */
export async function assertDurableInvoiceSource(a:OperationalActor,input:{draftId?:string;ingestionId?:string;documentId?:string}){
 const db=captureDB();
 if(input.documentId)await documentFor({db,businessId:a.businessId,userId:a.userId},input.documentId);
 if(!input.draftId&&!input.ingestionId)return;
 let query=db.from('invoice_ingestions').select('id,user_id,target,upload_status').eq('business_id',a.businessId).eq('user_id',a.userId);
 query=input.ingestionId?query.eq('id',input.ingestionId):query.eq('target->>targetId',input.draftId!);
 const response=await query.order('created_at',{ascending:false}).limit(1).maybeSingle();
 // Existing manual/legacy invoices remain usable before the additive migration.
 // An explicit ingestion reference always fails closed, including missing schema.
 if(!input.ingestionId&&['42P01','PGRST205'].includes(response.error?.code||''))return;
 const row=captureCheck(response);
 if(input.ingestionId&&!row)throw new AuthError('Invoice source not found.',404);
 if(row&&(row.upload_status!=='ready'||input.draftId&&row.target.targetId!==input.draftId))throw new AuthError('Finishing secure upload. Save the draft; the required original must be durable before posting.',409);
}
