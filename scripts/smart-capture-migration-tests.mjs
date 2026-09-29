import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  // Prerequisite shapes from migrations 003, 007 and 009.
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table public.businesses(id uuid primary key);
    create table public.external_parties(id uuid primary key);
    create table public.vision_documents(id uuid primary key);
    create table public.document_extractions(id uuid primary key);
    create function public.vision_business_id() returns uuid language sql stable
      as $$ select nullif(current_setting('test.business_id', true), '')::uuid $$;
  `);
  const files = ['022_vision_document_assets.sql', '023_draft_purchases.sql', '024_vision_usage.sql', '025_invoice_draft_review.sql'];
  for (let pass = 0; pass < 2; pass++) {
    for (const file of files) await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const business = '00000000-0000-4000-8000-000000000001';
  const other = '00000000-0000-4000-8000-000000000002';
  await db.exec(`insert into businesses values ('${business}'), ('${other}');
    set role service_role;
    select public.increment_ocr_usage('${business}', '2026-09');
    select public.increment_ocr_usage('${business}', '2026-09');
    select public.increment_ocr_usage('${other}', '2026-09');
    reset role;`);
  assert.equal((await db.query('select ocr_count from vision_usage where business_id=$1', [business])).rows[0].ocr_count, 2);
  const draftId = '00000000-0000-4000-8000-000000000003';
  await db.query('insert into draft_purchases(id,business_id,invoice_json) values ($1,$2,$3)', [draftId, business, { corrected: true }]);
  for (const file of files) await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  assert.deepEqual((await db.query('select invoice_json from draft_purchases where id=$1', [draftId])).rows[0].invoice_json, { corrected: true });
  assert.equal((await db.query('update draft_purchases set revision=revision+1 where id=$1 and revision=1 returning revision', [draftId])).rows[0].revision, 2);
  assert.equal((await db.query('update draft_purchases set revision=revision+1 where id=$1 and revision=1 returning revision', [draftId])).rows.length, 0);
  await db.exec(`set role authenticated; set test.business_id = '${business}';`);
  assert.equal((await db.query('select * from vision_usage')).rows.length, 1);
  await assert.rejects(db.query('select public.increment_ocr_usage($1, $2)', [business, '2026-09']), /permission denied/);
  for (const table of ['vision_document_assets', 'draft_purchases', 'vision_usage']) {
    assert.equal((await db.query(`select has_table_privilege('authenticated', '${table}', 'INSERT') as allowed`)).rows[0].allowed, false);
  }
  console.log('Migrations 022–025: first apply, data-preserving replay, revision conflicts, atomic increments and tenant permissions passed.');
} finally { await db.close(); }
