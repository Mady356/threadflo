import { createHash } from "node:crypto";
import { mkdir, open, link, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import { journalReceipt, mediaEstimate, recordMediaReceipt, recoverMediaReceipt, reserveChargedMedia, type Receipt } from "./media";
import { CreativeError, type Project } from "./store";
import { providerOperation } from "./pilot-dispatch";
import { readAcceptedJob } from "./pilot-recovery";
import type { Providers } from "./autonomous-providers";

export const creativeSchema="intelligence_creative";
export const hash=(value:unknown)=>createHash("sha256").update(Buffer.isBuffer(value)?value:JSON.stringify(value)).digest("hex");
type Operation={id:string;status:string;external_id:string|null;request_hash:string;result:unknown;usage:Record<string,unknown>|null};

async function rememberJob(root:string,id:string,externalId:string) {
  await mkdir(root,{recursive:true,mode:0o700});
  const file=join(root,id+".job"), pending=file+"."+crypto.randomUUID()+".partial";
  const handle=await open(pending,"wx",0o600);
  try {
    try { await handle.writeFile(externalId); await handle.sync(); } finally { await handle.close(); }
    await link(pending,file);
    const directory=await open(root,"r");
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await unlink(pending); }
}

export class Operations {
  constructor(private db:Pool,private run:string,private project:Project,private providers:Providers,
    private authorize:()=>Promise<void>) {}

  private async begin(name:string,provider:string,model:string,context:unknown) {
    await this.authorize();
    const requestHash=hash(context);
    const {rows:[fresh]}=await this.db.query<Operation>(`insert into ${creativeSchema}.ad_operations(run,name,provider,model,request_hash)
      values($1,$2,$3,$4,$5) on conflict(run,name) do nothing returning *`,[this.run,name,provider,model,requestHash]);
    const operation=fresh??(await this.db.query<Operation>(`select * from ${creativeSchema}.ad_operations
      where run=$1 and name=$2 and provider=$3 and model=$4`,[this.run,name,provider,model])).rows[0];
    if (!operation || operation.request_hash!==requestHash) throw new CreativeError("A started operation changed identity.",409);
    return {operation,fresh:Boolean(fresh)};
  }

  private async reserve(operation:Operation,provider:string,model:string,paid:boolean) {
    if (!paid || this.providers.mode==="fixture") return;
    const confirmed=await mediaEstimate(this.db,this.project.business,provider,model);
    if (confirmed.allowanceVersion!==this.providers.allowanceVersion || Date.parse(confirmed.price.date)<Date.now()-30*86_400_000 ||
      Date.parse(confirmed.price.date)>Date.now()) throw new CreativeError("Current operator-approved pricing and allowance required.",409);
    const reservation=await reserveChargedMedia(this.db,{business:this.project.business,request:{id:operation.id,model,
      prompt:"Phase 3 operation "+operation.request_hash,project:this.project.id},provider:{id:provider,requiresJournal:true},
      authorized:true,confirmed,journal:this.providers.journal,
      fence:this.providers.reservationFence?db=>this.providers.reservationFence!(db,provider,model,confirmed.price):undefined});
    if (reservation.replay) throw new CreativeError("Provider submission already reserved. Reconcile before continuing.",409);
  }

  private async receipt(id:string,receipt:Receipt,paid:boolean) {
    if (!paid || this.providers.mode==="fixture") return;
    const journal=this.providers.journal;
    if (journal) {
      try { await journalReceipt(journal,this.project.business,id,receipt); }
      catch { await recordMediaReceipt(this.db,this.project.business,id,receipt); return; }
      await recoverMediaReceipt(this.db,journal,this.project.business,id);
    } else throw new CreativeError("A durable receipt journal is required.",409);
  }

  private async finish(id:string,status:string,result:unknown,usage:Record<string,unknown>|null,externalId?:string|null) {
    await this.db.query(`update ${creativeSchema}.ad_operations set status=$2,result=$3,usage=$4,
      external_id=coalesce(external_id,$5),updated_at=now() where id=$1 and status in ('intent','accepted')`,
      [id,status,result===null?null:JSON.stringify(result),usage,externalId??null]);
  }

  private async uncertain(id:string) {
    await this.finish(id,"uncertain",null,null);
    await this.db.query(`update ${creativeSchema}.charges set status='uncertain' where business=$1 and request=$2 and status='submitting'`,
      [this.project.business,id]);
  }

  async sync<T>(name:string,provider:string,model:string,context:unknown,paid:boolean,call:(operationId:string)=>Promise<{value:T;usage?:Record<string,unknown>|null;externalId?:string|null;bytes?:Buffer}>) {
    const {operation,fresh}=await this.begin(name,provider,model,context);
    if (operation.status==="returned") return operation.result as T;
    if (!fresh) {
      await this.uncertain(operation.id);
      throw new CreativeError("An interrupted operation requires review before it can be repeated.",409);
    }
    await this.reserve(operation,provider,model,paid);
    try {
      const result=await providerOperation.run(operation.id,()=>call(operation.id));
      await this.receipt(operation.id,{bytes:result.bytes??Buffer.from(JSON.stringify(result.value)),externalId:result.externalId??null,
        usage:result.usage??null,actualMinor:null},paid);
      await this.finish(operation.id,"returned",result.value,result.usage??null,result.externalId);
      return result.value;
    } catch (error) { await this.uncertain(operation.id); throw error; }
  }

  async clip(name:string,context:unknown,input:{image:Buffer;prompt:string}):Promise<{bytes:Buffer;externalId:string}|null> {
    const provider=this.providers.video;
    const {operation,fresh}=await this.begin(name,provider.id,"gen4.5",context);
    if (operation.status==="returned" && operation.external_id) return {bytes:Buffer.from(operation.result as string,"base64"),externalId:operation.external_id};
    if (["uncertain","failed"].includes(operation.status)) throw new CreativeError("Video submission is unresolved.",409);
    const journal=this.providers.journal;
    let id=operation.external_id;
    if (!id && journal) {
      try { id=await readAcceptedJob(journal,operation.id); }
      catch (error) { if ((error as NodeJS.ErrnoException).code!=="ENOENT") throw error; }
    }
    if (!id && !fresh) {
      await this.uncertain(operation.id);
      throw new CreativeError("Video submission response was lost. Reconcile the provider job before retrying.",409);
    }
    if (!id) {
      await this.reserve(operation,provider.id,"gen4.5",true);
      try { id=await providerOperation.run(operation.id,()=>provider.submit({...input,id:operation.id})); }
      catch (error) { await this.uncertain(operation.id); throw error; }
      if (journal) await rememberJob(journal,operation.id,id).catch(()=>{ /* Database is the second durable path. */ });
    }
    await this.db.query(`update ${creativeSchema}.ad_operations set status='accepted',external_id=$2 where id=$1 and status='intent'`,[operation.id,id]);
    if (this.providers.mode==="authorised") await this.db.query(`update ${creativeSchema}.charges
      set external_id=coalesce(external_id,$3) where business=$1 and request=$2`,[this.project.business,operation.id,id]);
    if (fresh) return null;
    const state=await providerOperation.run(operation.id,()=>provider.poll(id!)).catch(()=>({state:"waiting"} as const));
    if (state.state==="waiting") return null;
    if (state.state!=="returned") {
      await this.uncertain(operation.id);
      throw new CreativeError("Provider job did not complete. Its billing remains unresolved.",409);
    }
    if (!provider.fetchVideo) throw new CreativeError("Provider output is unavailable.",409);
    let bytes:Buffer;
    try { bytes=await providerOperation.run(operation.id,()=>provider.fetchVideo!(state.url)); }
    catch {
      await this.uncertain(operation.id);
      throw new CreativeError("Provider output could not be recovered. Reconcile the accepted job.",409);
    }
    const usage={job:id,state:"completed",requestedSeconds:4};
    await this.receipt(operation.id,{bytes,externalId:id,usage,actualMinor:null},true);
    await this.finish(operation.id,"returned",bytes.toString("base64"),usage,id);
    return {bytes,externalId:id};
  }
}
