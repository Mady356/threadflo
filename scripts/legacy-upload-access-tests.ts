import assert from 'node:assert/strict';
import { assertLegacyUploadAccess } from '../lib/server/legacy-upload-access';
import type { OperationalActor } from '../lib/server/operational/authz';
import type { VisionContext } from '../lib/server/vision-storage';

const actor: OperationalActor = { userId:'alice',businessId:'store',businessGroupId:'group',role:'owner',isDemo:true };
const entity = '10000000-0000-4000-8000-000000000001';
const source = '/api/uploads/file/store/source';
type Row = Record<string, unknown>;
function context(tables: Record<string, Row[]>) {
  return { businessId: actor.businessId, userId: actor.userId, db: {
    from(table: string) {
      let rows = tables[table] || [];
      const query = {
        select() { return query; },
        eq(key: string, value: unknown) { rows=rows.filter(row=>row[key]===value);return query; },
        in(key: string, values: unknown[]) { rows=rows.filter(row=>values.includes(row[key]));return query; },
        limit(count: number) { rows=rows.slice(0,count);return query; },
        maybeSingle() { return Promise.resolve({data:rows[0]||null,error:null}); },
        then(resolve: (value:unknown)=>unknown) { return Promise.resolve(resolve({data:rows,error:null})); },
      };
      return query;
    },
  }} as unknown as VisionContext;
}
async function main() {
  const draft = {business_id:'store',user_id:'alice','document->>sourceUrl':source};
  await assertLegacyUploadAccess(context({voucher_drafts:[draft]}),actor,source);
  await assert.rejects(assertLegacyUploadAccess(context({voucher_drafts:[{...draft,user_id:'bob'}]}),actor,source),/not found/);
  await assert.rejects(assertLegacyUploadAccess(context({}),actor,source),/not found/);
  const published = {business_group_id:'group',company_entity_id:entity,status:'confirmed','raw_ocr_payload->voucher_document->>sourceUrl':source};
  const branch = {id:entity,business_group_id:'group'};
  await assertLegacyUploadAccess(context({purchase_entries:[published],company_entities:[branch]}),actor,source);
  await assert.rejects(assertLegacyUploadAccess(context({purchase_entries:[{...published,status:'draft'}],company_entities:[branch]}),actor,source),/not found/);
  await assert.rejects(assertLegacyUploadAccess(context({purchase_entries:[{...published,business_group_id:'other'}],company_entities:[branch]}),actor,source),/not found/);
  await assert.rejects(assertLegacyUploadAccess(context({purchase_entries:[published],company_entities:[branch],entity_access:[{user_id:'alice',company_entity_id:entity,permissions:{view:false}}]}),actor,source),/not found/);
  console.log('PASS legacy attachments require an owned draft or published record, enforce tenant/branch access, and hide unlinked sources.');
}
void main();
