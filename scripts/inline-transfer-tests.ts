import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {applyProduction,type Context,type Stock} from '../lib/production/workspace';
const stock=(id:string,status:string):Stock=>({id,product_id:`product-${id}`,company_entity_id:'store',location_id:'source',sku:`SKU-${id}`,barcode:`BAR-${id}`,quantity:6,status,metadata:{unit:'pcs',...(status==='reserved'?{reservation:'customer-order'}:{})}});
const stocks=[stock('one','in_stock'),stock('two','reserved')];
const context:Context={now:'2026-11-18T12:00:00Z',actor:'employee',role:'owner',stocks,products:stocks.map(row=>({id:row.product_id,title:row.sku})),locations:['source','destination'],locationEntities:{source:'store',destination:'store'},workers:[]};
const command={id:randomUUID(),revision:0,operationId:randomUUID(),action:'move' as const,payload:{from:'source',to:'destination',lines:stocks.map(row=>({stockId:row.id,quantity:2}))}};
const result=applyProduction(null,command,context,randomUUID);
assert.equal(result.job,null);assert.equal(result.movements.length,2);
for(const original of stocks){
  const source=result.stocks.find(change=>change.after.id===original.id)!.after;
  const destination=result.stocks.find(change=>change.after.location_id==='destination'&&change.after.product_id===original.product_id)!.after;
  assert.equal(source.quantity,4);assert.equal(destination.quantity,2);
  assert.equal(destination.barcode,original.barcode);assert.equal(destination.status,original.status);
  assert.deepEqual(destination.metadata,{...original.metadata,originStockId:original.id});
}
const invalid=structuredClone(command);invalid.payload.lines[1].quantity=99;
assert.throws(()=>applyProduction(null,invalid,context,randomUUID));
assert.equal(stocks[0].quantity,6,'Invalid batch does not mutate its input stock');
const duplicate=structuredClone(command);duplicate.payload.lines.push(duplicate.payload.lines[0]);
assert.throws(()=>applyProduction(null,duplicate,context,randomUUID),/Duplicate stock/);
console.log('Inline transfer engine: one multi-item batch, quantities/identity/reservations preserved, invalid and duplicate batches rejected.');
