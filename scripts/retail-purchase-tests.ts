import assert from 'node:assert/strict';
import {hashPayload} from '../lib/server/operational/authz';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {newDesignPhotoIndices,purchaseIntent,receiptErrors} from '../lib/threadflo/retail-workflow';
import {retailPurchaseFixture,id} from './retail-test-fixture';
async function main(){
 const db=await retailPurchaseFixture();
 try{
  const fixture=(n:number,unit='pcs',qty=11):VoucherDocument=>({id:id(n),form:'pe',h:{item_identity_version:3,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:`RETAIL-${n}`,date:'2026-10-01',physical_receipt_confirmed:true,reverse:false},conf:{},history:[],lines:[{id:id(n+1),pid:'',code:'Kalpana/Saree/NEW-DESIGN',supplierCode:'NEW-DESIGN',category:'saree',name:'New saree',qty,rate:100,unit,gst:0}]});
  const call=async(doc:VoucherDocument)=>{doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false);return(await db.query<{r:{document:VoucherDocument;purchaseId:string;stage:string}}>('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),doc,{...t,tax:t.cgst+t.sgst+t.igst}])).rows[0].r;};
  const doc=fixture(200);assert.deepEqual(receiptErrors(doc),[]);assert.deepEqual(newDesignPhotoIndices([...doc.lines,{...doc.lines[0],id:id(202)}]),[0]);
  const noReceipt=fixture(210);noReceipt.h.physical_receipt_confirmed=false;await assert.rejects(call(noReceipt),/physical_receipt/);
  const result=await call(doc);assert.equal(result.stage,'posted');
  const units=(await db.query<{barcode:string;quantity:number;metadata:Record<string,unknown>}>('select barcode,quantity,metadata from inventory_units where metadata->>\'purchaseId\'=$1',[result.purchaseId])).rows;
  assert.equal(units.length,11);assert.equal(new Set(units.map(u=>u.barcode)).size,11);assert(units.every(u=>Number(u.quantity)===1&&!u.metadata.pieceColour&&!u.metadata.condition));
  assert.deepEqual(await call(doc),result);assert.equal((await db.query('select * from purchase_entries')).rows.length,1);
  const changed=structuredClone(doc);changed.lines[0].qty=12;await assert.rejects(call(changed),/payload_changed/);
  const repeat=fixture(220);repeat.lines[0].qty=2;const replenish=await call(repeat);assert.equal(replenish.document.lines[0].pid,result.document.lines[0].pid);
  assert.equal((await db.query("select * from products where metadata->>'supplier_item_code'='NEW-DESIGN'")).rows.length,1);
  const short=fixture(230);short.lines[0].receivedQty=9;short.lines[0].heldQty=1;const pending=await call(short);assert.equal(pending.stage,'received');assert.equal(pending.document.lines[0].qty,11);
  const stock=(await db.query<{q:number}>('select sum(quantity) q from inventory_units where metadata->>\'purchaseId\'=$1',[pending.purchaseId])).rows[0];assert.equal(Number(stock.q),9);
  assert.equal((await db.query("select * from accounting_transactions where related_entity_id=$1",[pending.purchaseId])).rows.length,0);
  assert.equal(Number((await db.query<{total:number}>('select total from purchase_entries where id=$1',[pending.purchaseId])).rows[0].total),1100);
  const fabric=fixture(240,'mtr',2.5);fabric.lines[0].supplierCode='FABRIC-1';fabric.lines[0].code='Kalpana/Fabric/1';fabric.lines[0].category='fabric';const lot=await call(fabric);
  const lots=(await db.query<{quantity:number;barcode:string|null}>('select quantity,barcode from inventory_units where metadata->>\'purchaseId\'=$1',[lot.purchaseId])).rows;assert.equal(lots.length,1);assert.equal(Number(lots[0].quantity),2.5);assert.equal(lots[0].barcode,null);
  await assert.rejects(db.query('update inventory_units set barcode=\'CHANGED\' where barcode=$1',[units[0].barcode]),/immutable_piece/);
  await assert.rejects(db.query("select apply_stock_delta($1,$2,$3,-1,array['in_stock'],'sold')",[result.document.lines[0].pid,id(5),id(3)]),/retail_exact_stock_transition_required/);
  const beforePieces=(await db.query("select * from inventory_units where metadata->>'physicalIdentityVersion'='1' order by id")).rows;
  await db.query("select apply_stock_delta($1,$2,$3,2,array['in_stock'])",[result.document.lines[0].pid,id(5),id(3)]);
  assert.deepEqual((await db.query("select * from inventory_units where metadata->>'physicalIdentityVersion'='1' order by id")).rows,beforePieces,'Legacy aggregate replenishment does not increase a serialized piece.');
  await db.query("insert into products(id,business_group_id,sku,title,category,status,product_type,supplier_id,metadata,internal_code,current_entity_id) values($1,$2,'old-second','Legacy second','saree','active','item',$3,jsonb_build_object('supplier_item_code','RTS10','business_product_code','OLD-SECOND'),'OLD-SECOND',$4)",[id(16),id(2),id(4),id(3)]);
  const ambiguous=fixture(260);ambiguous.lines[0].supplierCode='RTS10';await assert.rejects(call(ambiguous),/ambiguous_design/);
  ambiguous.lines[0].selectedProductId=id(6);const linked=await call(ambiguous);assert.equal(linked.document.lines[0].pid,id(6));assert.equal(linked.document.lines[0].code,'OLD-CODE');
  const downgraded=structuredClone(short);downgraded.h.item_identity_version=1;await assert.rejects(call(downgraded),/cannot_downgrade/);
  const staleChoice=fixture(270);staleChoice.lines[0].supplierCode='RTS10';staleChoice.lines[0].selectedProductId=id(16);await assert.rejects(call(staleChoice),/selected_design_changed/);
  const countBeforeCollision=(await db.query('select id from purchase_entries')).rows.length;
  await db.query('update external_parties set name=$1 where id=$2',['Kalpana',id(40)]);
  const collision=fixture(280);collision.h.party=id(40);
  await assert.rejects(call(collision),/business_code_in_use/);
  assert.equal((await db.query('select id from purchase_entries')).rows.length,countBeforeCollision,'A naming collision rolls back without a second purchase.');
  const configuredRule={version:2,fields:['design','who','product','colour'],separator:'-',supplierLabels:{[id(4)]:'Craft House'},productLabels:{lehenga:'Lehenga'},colourLabels:{aubergine:'Aubergine'}};
  await db.query('select save_item_naming_rule($1,$2,$3,0)',[id(1),id(9),configuredRule]);
  const configured=fixture(290);configured.lines[0].category='lehenga';configured.lines[0].supplierCode='LD-91';
  const custom=await call(configured);assert.equal(custom.document.lines[0].code,'LD-91-Craft House-Lehenga');
  assert.equal((await call(doc)).document.lines[0].code,result.document.lines[0].code,'Changing naming settings never renames existing receipts.');
  console.log('PASS retail receipt: optional colour/photo, representative capture dedupe, 11 unique identities, unchanged replenish product, replay/hash guard, actual short/held stock with original payable and no posting, fractional lot preservation, immutable barcode.');
 }finally{await db.close();}
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
