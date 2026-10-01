import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../supabase/migrations/036_screen_specific_performance.sql', import.meta.url), 'utf8');
assert(!migration.includes('jsonb_object_length'), 'Do not use the nonexistent PostgreSQL function');
const predicate = migration.match(/jsonb_typeof\(document->'reactions'\)[\s\S]*?document->'reactions' <> '\{\}'::jsonb/)?.[0];
assert(predicate, 'Test the actual migration predicate');
const db = new PGlite();
try {
  for (const [document, expected] of [
    [{}, false],
    [{ reactions: null }, false],
    [{ reactions: {} }, false],
    [{ reactions: { item1: 'like' } }, true],
    [{ reactions: { item1: 'pass' } }, true],
    [{ reactions: [] }, false],
    [{ reactions: 'invalid' }, false],
    [{ reactions: 1 }, false],
  ]) {
    const { rows } = await db.query(`select coalesce((${predicate}), false) as has_reactions from (select $1::jsonb as document) fixture`, [JSON.stringify(document)]);
    assert.equal(rows[0].has_reactions, expected, JSON.stringify(document));
  }
  console.log('PASS: migration 036 reactions predicate (8 real PostgreSQL cases)');
  // Match the migrated product schema: identity extensions live in metadata.
  await db.exec(`create table products (id uuid, business_group_id uuid, title text, sku text, status text, metadata jsonb);
    insert into products values ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Test kurta','SKU1','active','{"business_product_code":"KURTA-TEST","piece_serial":"P1"}');`);
  const productFunction = migration.match(/create or replace function public\.production_product_search\([\s\S]*?\$\$;/)?.[0];
  assert(productFunction);
  await db.exec(productFunction);
  const result = await db.query(`select public.production_product_search('10000000-0000-4000-8000-000000000002','kurta-test') as result`);
  assert.equal(result.rows[0].result.rows.length, 1);
  assert.equal(result.rows[0].result.rows[0].business_product_code, 'KURTA-TEST');
  assert.equal(result.rows[0].result.rows[0].piece_serial, 'P1');
  console.log('PASS: production product search reads and searches metadata without nonexistent columns');
} finally {
  await db.close();
}
