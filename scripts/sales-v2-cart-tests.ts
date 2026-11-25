import assert from "node:assert/strict";
import { groupCartLines,checkoutItemTotals } from "../lib/threadflo/sales-cart";
import type { VoucherLine } from "../lib/threadflo/voucher-config";
import {addSaleLine,type SalesVisit} from '../lib/threadflo/sales-visit';
import {stagePiece} from '../lib/threadflo/retail-workflow';
const base: VoucherLine = {
  id: "line1",
  pid: "product1",
  name: "Kurta",
  code: "CK18",
  qty: 1,
  rate: 1050,
  unit: "pcs",
  pieceColour: "Navy",
  pieceSize: "M",
  stockId: "piece1",
  stockBarcode: "BAR1",
};
const same = { ...base, id: "line2", stockId: "piece2", stockBarcode: "BAR2" };
const lines = [
  base,
  same,
  { ...same, id: "large", pieceSize: "L" },
  {
    ...same,
    id: "other-order",
    sourceSalesOrderId: "SO2",
    sourceSalesOrderLineId: "demand2",
  },
  { ...same, id: "collect", handover: "Collect later" },
];
const groups = groupCartLines(lines);
assert.equal(groups.length, 4);
assert.deepEqual(
  groups[0].map((l) => l.stockBarcode),
  ["BAR1", "BAR2"],
);
const visit={document:{h:{},lines:[]}} as unknown as SalesVisit;
const unbound={...base,stockId:undefined,stockBarcode:undefined,pieceColour:undefined,pieceSize:undefined,requestedColour:'Navy',requestedSize:'M',variant:'Navy · M',disc:0};
addSaleLine(visit,unbound);addSaleLine(visit,{...unbound,id:'same'});
assert.equal(visit.document.lines.length,1);assert.equal(visit.document.lines[0].qty,2);
for(const change of [{id:'large',requestedSize:'L',variant:'Navy · L'},{id:'red',requestedColour:'Red',variant:'Red · M'},{id:'price',rate:1100},{id:'discount',disc:5},{id:'source',sourceSalesOrderId:'SO2',sourceSalesOrderLineId:'demand2'},{id:'later',handover:'Collect later'}])addSaleLine(visit,{...unbound,...change});
assert.equal(visit.document.lines.length,7,'Different variant, price, discount, source demand and handover never merge');
const piece={id:'exact',barcode:'EXACT',quantity:1,unit:'pcs',colour:'Navy',size:'M',serialized:true,revision:1};
assert.equal(stagePiece(unbound,piece,[]).pieceSize,'M');
assert.throws(()=>stagePiece(unbound,{...piece,size:'L'},[]),/does not match/);
assert.throws(()=>stagePiece(unbound,{...piece,size:undefined},[]),/does not match/,'An unknown size cannot silently satisfy M');
assert.throws(()=>stagePiece(unbound,{...piece,colour:'Red'},[]),/does not match/);
assert.throws(()=>stagePiece(unbound,{...piece,unit:'m'},[]),/different unit/);
assert.equal(groups[1][0].pieceSize, "L");
assert.equal(groups.flat().length, lines.length);
assert.deepEqual(
  lines[0],
  base,
  "Presentation does not mutate exact physical or source facts",
);
const draft={document:{form:'si',h:{tax_inclusive:true,discount_ch:600,freight:100,packing:50,other_ch:25},lines:[{...base,qty:2,rate:1000},{...same,id:'kid',qty:1,rate:630}],conf:{},history:[]}} as unknown as SalesVisit;
const original=structuredClone(draft);assert.equal(checkoutItemTotals(draft).items,2630);assert.deepEqual(draft,original,'A display-only before-bill subtotal never edits draft money or source snapshots');
console.log(
  "PASS cart presentation keeps exact identities and separate size, SO-demand allocation and handover groups; same variant can display quantity two without duplicating a barcode.",
);
