import assert from "node:assert/strict";
import { addSaleLine, validateVisit, type SalesVisit } from "../lib/threadflo/sales-visit";
import { customerMobile, customerSearchPattern } from "../lib/threadflo/customer-details";
import { legacyRouteDestination } from "../lib/threadflo/routes";
import { projectProductionEvent, sweepProductionEvents } from "../lib/communications/production";
import { precheck } from "../lib/communications/core";
import { updateRule } from "../lib/communications/service";

async function main() {
  const v = {
    id: "visit", document: { id: "visit", form: "si", h: {date:"2026-10-20",godown:"shop",party:"customer",customer_name:"Fixture",mobile:"9876543210"},lines:[],conf:{},history:[] },
    context:{occasion:"Wedding"},filters:{},payments:[],requests:[],
  } as unknown as SalesVisit;
  const line = {id:"first",pid:"item",name:"Saree",code:"S-1",unit:"pcs",qty:1,rate:100,gst:5};
  addSaleLine(v,line);
  addSaleLine(v,{...line,id:"second"});
  assert.equal(v.document.lines.length,1);
  assert.equal(v.document.lines[0].qty,2);
  v.document.lines[0].service="Hem";
  const added = addSaleLine(v,{...line,id:"third"});
  assert.equal(v.document.lines.length,2);
  assert.equal(added.id,"third");
  assert.equal(v.document.lines[0].qty,2);
  assert.throws(()=>addSaleLine(v,{...line,id:"unique"},true),/uniquely/);
  validateVisit(v,true);
  for (const [field, value, message] of [["party","",/customer/],["mobile","123",/mobile/]] as const) {
    const invalid=structuredClone(v); invalid.document.h[field]=value;
    assert.throws(()=>validateVisit(invalid,true),message);
    validateVisit(invalid,false); // incomplete drafts remain resumable
  }
  const noOccasion=structuredClone(v); noOccasion.context.occasion="";
  assert.throws(()=>validateVisit(noOccasion,true),/occasion/);
  assert.equal(customerMobile("+91 98765 43210"),"9876543210");
  assert.equal(customerMobile("00919876543210"),"9876543210");
  assert.equal(customerMobile("hello9876543210"),null);
  assert.equal(customerMobile("1234567890"),null);
  const pattern=customerSearchPattern('a%,phone.neq.x"');
  assert(pattern.startsWith('"%') && pattern.endsWith('%"'));
  assert(pattern.includes('\\"'));
  assert.equal(legacyRouteDestination("/purchase/inventory-master"),null);
  assert.equal(legacyRouteDestination("/settings/bridge"), "/more/settings/bridge");
  assert.equal(legacyRouteDestination("/more/settings/bridge"), null);
  const old=process.env.COMMS_AUTOMATIONS_ALLOWED;
  delete process.env.COMMS_AUTOMATIONS_ALLOWED;
  let calls=0;
  const db=new Proxy({}, {get(){return ()=>{calls++;throw Error("Unexpected database call");};}}) as any;
  assert.equal(await projectProductionEvent(db,{action:"issue"} as any),"automations_disabled");
  assert.equal(await projectProductionEvent(db,{action:"receive"} as any),"automations_disabled");
  assert.equal(await sweepProductionEvents(db),0);
  assert.equal(precheck({purpose:"automation",connection:null,contact:null,rule:null}),"automation_off");
  await assert.rejects(updateRule({canManage:true} as any,"production.job_issued",{enabled:true},db),/disabled/);
  assert.equal(calls,0,"Disabled automation must not enqueue or read production events");
  if(old===undefined)delete process.env.COMMS_AUTOMATIONS_ALLOWED; else process.env.COMMS_AUTOMATIONS_ALLOWED=old;
  console.log("PASS: checkout fields, incomplete drafts, Indian phones, escaped search, alteration line isolation, unique pieces, inventory route and default-off automation");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
