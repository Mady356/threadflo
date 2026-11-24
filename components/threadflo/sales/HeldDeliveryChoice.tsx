"use client";
import {Button,Sheet} from "../ui";
import type {SalesOrderFulfilmentState} from "@/lib/threadflo/sales-fulfilment";
/** Native F30 keeps or releases exact holds in the same preference operation.
 * Closing this decision never writes or releases anything. */
export function HeldDeliveryChoice({state,busy,locked,close,save}:{state:SalesOrderFulfilmentState;busy:boolean;locked:boolean;close:()=>void;save:(releaseHeld:boolean)=>void}){
 const count=state.reservations.reduce((n,r)=>n+Number(r.quantity),0),barcodes=state.reservations.map(r=>state.pieces.find(p=>p.id===r.stock_id)?.barcode).filter(Boolean),pieces=state.order.lines.every(l=>["pc","pcs","piece","pieces"].includes(l.unit.toLowerCase()));
 return <div className="sales-v2-delivery-sheet sales-v2-held-delivery" data-figma-node="2470:9629"><Sheet title="Change delivery preference" paused={busy} onClose={close} closeIconSrc="/approved/icons/fulfilment-close.svg" initialFocus="container">
  <p className="sales-v2-held-caption">{pieces?`${count} exact pieces are`:"Exact item quantities are"} currently reserved for this Sales Order.</p>
  <div className="sales-v2-held-summary"><strong>{pieces?`${count} ready pieces`:"Ready items"} held for {state.order.customer.name}</strong><p>{barcodes.length===state.reservations.length?barcodes.join(" / "):"Original held inventory identities retained"}</p><small>Changing delivery timing alone must not silently release or sell these pieces.</small></div>
  <p className="sales-v2-held-explanation">Keep exact reservations, or explicitly release them back into availability.</p>
  <Button variant="primary" loading={busy} disabled={locked} onClick={()=>save(false)}>Keep reservation · allow partial</Button><Button variant="navigation" className="tf-native-outline" disabled={locked} onClick={()=>save(true)}>Release held pieces · allow partial</Button>
 </Sheet></div>;
}
