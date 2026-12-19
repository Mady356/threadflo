const { createClient } = require('@supabase/supabase-js');
const { randomUUID } = require('node:crypto');
const { blankJob } = require('tsx/cjs/api').require('../../lib/production/workspace.ts', __filename);
const fs = require('node:fs');
const [statusPath, identitiesPath] = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(statusPath));
const owner = JSON.parse(fs.readFileSync(identitiesPath)).ownerA;
const assert = require('node:assert/strict');
assert.equal(config.API_URL, 'http://127.0.0.1:55721');
const db = new URL(config.DB_URL);
assert.equal(db.host, '127.0.0.1:55722');
assert.equal(db.pathname, '/postgres');
assert.match(owner.email, /@combined\.threadflo\.test$/);
const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY);
const auth = createClient(config.API_URL, config.ANON_KEY);
const value = r => { if(r.error) throw Error(r.error.message); return r.data; };
async function main() {
  const login = value(await auth.auth.signInWithPassword({email:owner.email,password:owner.password}));
  assert.equal(login.user.id,owner.id);
  const group = value(await admin.from('business_groups').select('id,name').eq('id',owner.business).single());
  assert.equal(group.name,'Fictional Atelier A');
  const url = 'http://127.0.0.1:3218/api/production/workspace';
  for (const [index, worker, process, item, unit, qty] of [[1,'Ramesh','Embroidery','Cotton kurta','pcs',10],[2,'Salim','Stitching','Cotton lining','m',20]]) {
    const id = n => (index === 2 && n === 4 ? '60b80002' : '60b80000')+'-0000-4000-8000-'+String(index*100+n).padStart(12,'0');
    for (const [table, record] of [
      ['external_parties',{id:id(1),name:worker,party_type:'karigar',metadata:{workTypes:[process]},business_group_id:owner.business}],
      ['products',{id:id(2),sku:'V3-'+index,title:item,category:'Material',status:'active',business_group_id:owner.business}],
      ['inventory_units',{id:id(3),product_id:id(2),sku:'V3-'+index,status:'in_stock',quantity:qty+5,location_id:owner.location,company_entity_id:owner.branch,metadata:{unit}}]
    ]) {
      const scopeColumn = table === 'inventory_units' ? 'company_entity_id' : 'business_group_id';
      const current = value(await admin.from(table).select(scopeColumn).eq('id', record.id).maybeSingle());
      if (current) assert.equal(current[scopeColumn], record[scopeColumn], 'Fixture belongs to a different workspace');
      else value(await admin.from(table).insert(record));
    }
    const job=value(await admin.from('production_jobs').select('id,workspace').eq('id',id(4)).maybeSingle());
    if (job) {
      assert.equal(job.workspace.entity, owner.branch);
      assert.equal(job.workspace.worker, id(1));
      if (job.workspace.status === 'active') continue;
      assert.equal(job.workspace.status, 'draft');
    }
    const document=Object.assign(blankJob(id(4),owner.branch,new Date().toISOString()),{worker:id(1),source:owner.location,process,due:index===1?'2026-12-15':'',inputs:[{id:id(5),stockId:id(3),productId:id(2),name:item,code:'V3-'+index,unit,quantity:qty,used:0,unused:0,scrap:0,loss:0}]});
    async function command(action, revision) {
      const response=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+login.session.access_token,'content-type':'application/json'},body:JSON.stringify({entity:owner.branch,command:{id:id(4),revision,action,operationId:randomUUID(),payload:{},...(action==='save'?{document}:{})}})});
      const body=await response.json(); if(!response.ok)throw Error(action+' '+response.status+' '+body.error);return body.job;
    }
    const draft=job?.workspace || await command('save',0);
    await command('issue',draft.revision);
    console.log('Issued local '+worker+' fixture');
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
