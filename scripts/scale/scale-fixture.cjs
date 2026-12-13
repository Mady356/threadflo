/**
 * Temporary synthetic businesses for scale tests. Fictional data, loopback Supabase only.
 *
 * Builds on the cap-seller fixture (scripts/perf/shopkeeper-fixture.cjs) and adds the
 * records a growing merchant accumulates: customers, suppliers' purchase history with lines,
 * cash sales with lines, stock movements for every receipt and sale, and accounting rows.
 *
 * Sizes (products are colourway variants; stock units are rows in inventory_units):
 *   small  :  1,000 products ·  10,000 units
 *   medium : 10,000 products · 100,000 units
 *   large  : 50,000 products · 500,000 units
 *
 * Every fixture row carries the run code so cleanup removes exactly what was added.
 */
const assert = require("node:assert/strict");
const { seedShopkeeper } = require("../perf/shopkeeper-fixture.cjs");

const SIZES = {
  small: { designs: 200, pieces: 10, jobsPerWorker: 80 },
  medium: { designs: 2000, pieces: 10, jobsPerWorker: 100 },
  large: { designs: 10000, pieces: 10, jobsPerWorker: 200 },
};

async function seedScale(db, ids, size) {
  assert.equal(db.connectionParameters.host, "127.0.0.1", "Seed loopback stacks only");
  const s = SIZES[size];
  assert(s, `Unknown size ${size}`);
  process.env.PERF_DESIGNS = String(s.designs);
  process.env.PERF_PIECES = String(s.pieces);
  process.env.PERF_JOBS_PER_WORKER = String(s.jobsPerWorker);
  // shopkeeper-fixture reads SCALE at require time; re-require with the new env.
  delete require.cache[require.resolve("../perf/shopkeeper-fixture.cjs")];
  const base = await require("../perf/shopkeeper-fixture.cjs").seedShopkeeper(db, ids);
  const run = base.run;
  const { group, branch, location, owner } = ids;
  const products = base.counts.products;
  const customers = Math.max(500, Math.round(products / 2));
  const sales = Math.max(500, Math.round(products / 2));
  const purchases = Math.max(50, Math.round(products / 20));
  await db.query("begin");
  try {
    await db.query(
      `insert into customers(id,name,phone,business_group_id,metadata,created_at)
       select gen_random_uuid(),'Fictional Customer '||lpad(c::text,6,'0')||' '||$2::text,'7'||lpad(c::text,9,'0'),$1,
         jsonb_build_object('perfFixture',$2::text,'businessCode','CUST'||lpad(c::text,6,'0')),now()-((c%720)||' hours')::interval
       from generate_series(1,$3::integer) c`,
      [group, run, customers],
    );
    // Purchases: each supplier invoice carries 20 variants x 10 pieces.
    await db.query(
      `with sup as (select id,row_number() over (order by name) sn from external_parties where business_group_id=$1 and party_type='supplier' and metadata->>'perfFixture'=$2::text)
       insert into purchase_entries(id,company_entity_id,supplier_id,invoice_number,invoice_date,subtotal,tax_total,total,status,created_by,created_at,business_group_id,normalized_payload)
       select gen_random_uuid(),$3,(select id from sup where sn=1+(n%8)),'PINV-'||$2::text||'-'||lpad(n::text,6,'0'),current_date-(n%365),0,0,0,'posted',$4,
         now()-((n%365)||' days')::interval-(n||' seconds')::interval,$1,jsonb_build_object('perfFixture',$2::text)
       from generate_series(1,$5::integer) n`,
      [group, run, branch, owner, purchases],
    );
    await db.query(
      `with pe as (select id,row_number() over (order by invoice_number) pn from purchase_entries where business_group_id=$1 and normalized_payload->>'perfFixture'=$2::text),
            pr as (select id,sku,price,row_number() over (order by sku) rn from products where business_group_id=$1 and metadata->>'perfFixture'=$2::text)
       insert into purchase_line_items(purchase_entry_id,product_id,raw_description,quantity,unit,rate,line_total,metadata)
       select pe.id,pr.id,pr.sku,10,'pcs',pr.price*0.45,pr.price*4.5,jsonb_build_object('perfFixture',$2::text)
       from pr join pe on pe.pn=1+((pr.rn-1)/20)`,
      [group, run],
    );
    await db.query(
      `update purchase_entries p set subtotal=t.s,total=t.s from (select purchase_entry_id id,sum(line_total) s from purchase_line_items group by 1) t
       where t.id=p.id and p.business_group_id=$1 and p.normalized_payload->>'perfFixture'=$2::text`,
      [group, run],
    );
    // Cash sales of sold pieces: two pieces per invoice.
    await db.query(
      `with cu as (select id,name,row_number() over (order by name) cn from customers where business_group_id=$1 and metadata->>'perfFixture'=$2::text)
       insert into sale_entries(id,business_group_id,company_entity_id,customer_id,invoice_number,sale_date,subtotal,discount_total,tax_total,total,status,created_at,customer_name,created_by)
       select gen_random_uuid(),$1,$3,cu.id,'SINV-'||$2::text||'-'||lpad(n::text,6,'0'),current_date-(n%365),0,0,0,0,'confirmed',
         now()-((n%365)||' days')::interval-(n||' seconds')::interval,cu.name,$4
       from generate_series(1,$5::integer) n join cu on cu.cn=1+(n%(select count(*) from cu))`,
      [group, run, branch, owner, sales],
    );
    await db.query(
      `with se as (select id,row_number() over (order by invoice_number) sn from sale_entries where business_group_id=$1 and invoice_number like 'SINV-'||$2::text||'-%'),
            pr as (select id,price,row_number() over (order by sku) rn from products where business_group_id=$1 and metadata->>'perfFixture'=$2::text)
       insert into sale_line_items(sale_entry_id,product_id,quantity,selling_price,line_total)
       select se.id,pr.id,1,pr.price,pr.price from se join pr on pr.rn in (1+((se.sn*2-2)%(select count(*) from pr)),1+((se.sn*2-1)%(select count(*) from pr)))`,
      [group, run],
    );
    await db.query(
      `update sale_entries s set subtotal=t.s,total=t.s from (select sale_entry_id id,sum(line_total) s from sale_line_items group by 1) t
       where t.id=s.id and s.business_group_id=$1 and s.invoice_number like 'SINV-'||$2::text||'-%'`,
      [group, run],
    );
    // Stock movements: one receipt per stock row, one sale per sold piece.
    await db.query(
      `insert into inventory_movements(product_id,to_location,movement_type,quantity,reason,created_at,business_group_id,to_entity_id,to_location_id,related_entity_type,created_by)
       select u.product_id,'Main Godown','inward',greatest(u.quantity,1),'perf:'||$2::text,u.received_date::timestamptz,$1,$3,$4,'perf_fixture',$5
       from inventory_units u join products p on p.id=u.product_id where p.business_group_id=$1 and p.metadata->>'perfFixture'=$2::text`,
      [group, run, branch, location, owner],
    );
    await db.query(
      `insert into inventory_movements(product_id,from_location,movement_type,quantity,reason,created_at,business_group_id,from_entity_id,from_location_id,related_entity_type,created_by)
       select u.product_id,'Main Godown','sale',1,'perf:'||$2::text,u.received_date::timestamptz+interval '3 days',$1,$3,$4,'perf_fixture',$5
       from inventory_units u join products p on p.id=u.product_id where p.business_group_id=$1 and p.metadata->>'perfFixture'=$2::text and u.status='sold'`,
      [group, run, branch, location, owner],
    );
    await db.query(
      `insert into accounting_transactions(company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,debit_account,credit_account,amount,business_group_id,export_status)
       select $3::uuid,'sale','sale_entry',id,sale_date,'Cash','Sales',total,$1::uuid,'not_exported' from sale_entries where business_group_id=$1 and invoice_number like 'SINV-'||$2::text||'-%'
       union all
       select $3::uuid,'purchase','purchase_entry',id,invoice_date,'Purchases','Creditors',total,$1::uuid,'not_exported' from purchase_entries where business_group_id=$1 and normalized_payload->>'perfFixture'=$2::text`,
      [group, run, branch],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  for (const t of ["customers", "purchase_entries", "purchase_line_items", "sale_entries", "sale_line_items", "inventory_movements", "accounting_transactions"])
    await db.query(`analyze public.${t}`);
  const counts = (
    await db.query(
      `select (select count(*) from products where business_group_id=$1)::int products,
        (select count(*) from inventory_units where company_entity_id=$2)::int stock_units,
        (select coalesce(sum(quantity),0) from inventory_units where company_entity_id=$2 and status='in_stock')::numeric available_quantity,
        (select count(*) from customers where business_group_id=$1)::int customers,
        (select count(*) from external_parties where business_group_id=$1)::int parties,
        (select count(*) from purchase_entries where business_group_id=$1)::int purchases,
        (select count(*) from sale_entries where business_group_id=$1)::int sales,
        (select count(*) from production_jobs where business_group_id=$1)::int jobs,
        (select count(*) from inventory_movements where business_group_id=$1)::int movements,
        (select count(*) from accounting_transactions where business_group_id=$1)::int accounting`,
      [group, branch],
    )
  ).rows[0];
  return { ...base, size, counts };
}

/** Removes everything the business owns, child rows first. Loopback only. */
async function cleanupBusiness(db, group) {
  assert.equal(db.connectionParameters.host, "127.0.0.1", "Clean loopback stacks only");
  await db.query("begin");
  try {
    await db.query("set local session_replication_role = replica"); // skip audit triggers for a fixture-only purge
    const ents = `(select id from company_entities where business_group_id=$1)`;
    const prods = `(select id from products where business_group_id=$1)`;
    for (const sql of [
      `delete from sale_line_items where sale_entry_id in (select id from sale_entries where business_group_id=$1)`,
      `delete from purchase_line_items where purchase_entry_id in (select id from purchase_entries where business_group_id=$1)`,
      `delete from production_job_events where production_job_id in (select id from production_jobs where business_group_id=$1)`,
      `delete from accounting_transactions where business_group_id=$1`,
      `delete from inventory_movements where business_group_id=$1`,
      `delete from sale_entries where business_group_id=$1`,
      `delete from purchase_entries where business_group_id=$1`,
      `delete from production_jobs where business_group_id=$1`,
      `delete from inventory_units where product_id in ${prods} or company_entity_id in ${ents}`,
      `delete from products where business_group_id=$1`,
      `delete from customers where business_group_id=$1`,
      `delete from external_parties where business_group_id=$1`,
    ])
      await db.query(sql, [group]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

module.exports = { seedScale, cleanupBusiness, SIZES };
