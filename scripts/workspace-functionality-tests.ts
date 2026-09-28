import assert from 'node:assert/strict';
import { parseCsv } from '../lib/threadflo/csv';
import { validateVoucher, type VoucherDocument } from '../lib/threadflo/voucher-config';
import { submitVoucher } from '../lib/threadflo/submit';
import { seedOriginal, type Store } from '../lib/threadflo/data';

async function run() {
  assert.deepEqual(parseCsv('\uFEFFName,Code\r\n"Silk, blue","A"\r\n"Two\nlines","B"'),[{name:'Silk, blue',code:'A'},{name:'Two\nlines',code:'B'}]);
  assert.throws(()=>parseCsv('Name,Name\na,b'),/unique/);
  assert.throws(()=>parseCsv('Name,Code\n"unclosed,a'),/not closed/);
  assert.throws(()=>parseCsv('Name,Code\na,b,c'),/expected 2/);
  const doc:VoucherDocument={id:'draft',form:'si',h:{party:'customer',godown:'chosen',date:'2026-09-28',pay_cash:10},lines:[{id:'line',pid:'product',name:'Silk',code:'CODE',qty:1,rate:10}],conf:{},history:[]};
  assert.deepEqual(validateVoucher(doc),[]);
  assert.ok(validateVoucher({...doc,h:{...doc.h,pay_cash:-1}}).length);
  assert.ok(validateVoucher({...doc,lines:[{...doc.lines[0],rate:'NaN'}]}).length);
  assert.ok(validateVoucher({...doc,h:{...doc.h,date:''}}).length);
  const calls:{form:string;payload:Record<string,any>}[]=[];
  const store={businessGroup:{id:'business'},activeEntityId:'branch',companyEntities:[],parties:[{id:'customer',name:'Chosen customer'}],submitOperationalForm:async(form:string,payload:Record<string,any>)=>{calls.push({form,payload});return {primaryRecord:{id:`record-${calls.length}`}}}} as unknown as Store;
  assert.equal(await submitVoucher(store,doc),'record-1');
  assert.equal(calls[0].payload.customer_id,'customer');
  assert.equal(calls[0].payload.location_id,'chosen');
  assert.equal(calls[0].payload.sale_date,'2026-09-28');
  for(const form of ['pe','ji','jr','gt','pr','sr'] as const){await submitVoucher(store,{...doc,form,h:{...doc.h,orig:'original',from:'chosen',to:'other'},lines:[{...doc.lines[0],received:1}]});}
  assert.equal(calls.length,7);
  assert.equal(calls[2].payload.from_location_id,'chosen');
  assert.equal(calls[5].payload.location_id,'chosen');
  assert.equal(calls[6].payload.location_id,'chosen');
  const original={...doc,id:'issue',form:'ji' as const,lines:[{...doc.lines[0],qty:5}]};
  const receiveStore={jobIssueSlips:[{id:'issue',job_id:'job'}],jobIssueLineItems:[{id:'issue-line',job_issue_id:'job',product_passport_id:'product'}],jobReceiveLines:[{job_issue_line_item_id:'issue-line',quantity_received:2,quantity_rejected:1}],jobReceives:[]} as unknown as Store;
  const receipt=seedOriginal(receiveStore,{...doc,form:'jr'},original);
  assert.equal(receipt.lines[0].issueLineId,'issue-line');
  assert.equal(receipt.lines[0].received,2);
  console.log('Workspace regression checks passed: CSV, validation, seven form adapters, partial receipt mapping.');
}
void run();
