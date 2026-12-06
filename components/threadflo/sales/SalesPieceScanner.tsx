"use client";
import { useRef } from "react";
import { ProductCodeScannerDialog, resolutionPanel, type ScanPanel } from "@/components/os/ProductCodeScannerDialog";
import { lookupLabel, type ScanRecord } from "@/lib/scanner/identity";
import { loadSalePieces } from "@/lib/threadflo/sales-piece-source";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import type { RetailPiece } from "@/lib/threadflo/retail-workflow";

type Props = {
  entity:string; location:string; lines:VoucherLine[]; target?:VoucherLine; close:()=>void;
  add:(productId:string,piece:RetailPiece,colour:string,signal:AbortSignal)=>Promise<void>;
};
const denied=(record:ScanRecord,reason:string):ScanPanel=>({kind:"ineligible",eyebrow:"Not available for this sale",title:record.name,detail:record.code,meta:reason});
export function SalesPieceScanner(props:Props) {
  const latest=useRef(props);latest.current=props;
  const {entity,location,target,lines}=props;
  const duplicate=(piece:RetailPiece)=>piece.serialized && latest.current.lines.some(l=>l.stockId===piece.id || Boolean(piece.barcode) && l.stockBarcode===piece.barcode);
  const already=(p:RetailPiece):ScanPanel=>({kind:"duplicate",title:"Already in sale",detail:p.barcode || p.id,meta:"The draft quantity is unchanged."});
  const load=(productId:string,signal:AbortSignal,barcode?:string)=>loadSalePieces(target || {pid:productId},entity,location,{signal,barcode});
  function confirm(record:ScanRecord,piece:RetailPiece):ScanPanel {
    if(duplicate(piece))return already(piece);
    let colour="";
    return {kind:"match",eyebrow:piece.serialized?"Piece found":"Stock lot selected",title:record.name,
      detail:[piece.serialized?"Piece":"Stock lot",piece.barcode || piece.id,piece.size && "Size "+piece.size].filter(Boolean).join(" · "),
      meta:["Item code · "+record.itemCode,record.location && "Available · "+record.location].filter(Boolean).join(" · "),
      colour:piece.serialized && !piece.colour ? {value:"",set:v=>{colour=v.trim();}} : undefined,
      actions:[{label:"Add to sale",run:async signal=>{
        if(duplicate(piece))return already(piece);
        const found=await lookupLabel("sales",entity,record.code,signal,location);
        if(found.kind!=="match" || found.record.id!==record.id || found.record.productId!==record.productId)
          return denied(record,"This label changed. Check the item again.");
        const page=await load(record.productId,signal,piece.barcode || undefined);
        const fresh=page.pieces.find(p=>p.id===piece.id);
        if(!fresh || fresh.revision!==piece.revision || fresh.serialized!==piece.serialized || fresh.barcode!==piece.barcode)
          return denied(record,"Stock changed. Select the physical stock again.");
        if(duplicate(fresh))return already(fresh);
        if(fresh.serialized && !fresh.colour && !colour)throw Error("Enter the colour on the physical piece before adding.");
        signal.throwIfAborted();
        await latest.current.add(record.productId,fresh,colour,signal);
        return {kind:"added",title:"Added",detail:[record.name,fresh.barcode || fresh.id].join(" · ")};
      }}]};
  }
  async function resolve(code:string,signal:AbortSignal):Promise<ScanPanel> {
    const result=await lookupLabel("sales",entity,code,signal,location);
    if(result.kind!=="match")return resolutionPanel(result,code,resolve);
    const record=result.record;
    if(target && record.productId!==target.pid)return denied(record,"Choose stock for the selected cart item.");
    if(record.kind==="job" || record.kind==="master")return denied(record,"Choose a saleable catalogue variant.");
    if(record.reason && !target?.sourceSalesOrderId)return denied(record,record.reason);
    if(record.kind==="piece") {
      const rows=await load(record.productId,signal,record.code);
      const piece=rows.pieces.find(p=>p.id===record.id && p.serialized);
      return piece ? confirm(record,piece) : denied(record,record.reason || "This piece is unavailable at the selected selling location.");
    }
    return {kind:"choice",eyebrow:record.kind==="lot"?"Stock lot found":"Item found",title:record.name,
      detail:record.code,meta:"Select the physical stock for this sale.",actions:[{label:"Choose stock",run:async signal=>{
        const page=await load(record.productId,signal);
        if(!page.pieces.length)return denied(record,"No eligible stock at the selected selling location.");
        const pieces=page.pieces.filter(p=>!duplicate(p));
        return {kind:"selection",title:record.name,detail:"From label "+record.code,
          meta:pieces.length?"Select the physical stock you’re selling. Nothing has been added yet.":"All available pieces are already in sale.",
          actions:pieces.map(p=>({label:(p.serialized?"Select this piece":"Select this lot")+" · "+(p.barcode || p.id),
            run:async()=>confirm(record,p)}))};
      }}]};
  }
  return <ProductCodeScannerDialog open workflow="sales" entity={entity} resolve={resolve} onClose={props.close}
    context={"Current sale · "+lines.reduce((n,l)=>n+Number(l.qty || 0),0)+" pieces"}/>;
}
