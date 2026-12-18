/**
 * Realistically sized, fictional cap-seller catalogue for mobile timing runs.
 * Writes only to a loopback Supabase stack created for this measurement.
 *
 * Scale (one branch, one godown):
 *  - 400 cap designs x 5 colourways = 2,000 quantity-tracked variant products
 *  - 10 labelled pieces per variant = 20,000 piece rows (15% sold), plus 400 lot rows
 *  - 30 job workers, 100 production jobs each = 3,000 jobs over the last year
 *  - 2 events per job plus a payment on completed jobs (about 8,500 events)
 */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const SCALE = {
  designs: Number(process.env.PERF_DESIGNS || 400),
  colourways: 5,
  piecesPerVariant: Number(process.env.PERF_PIECES || 10),
  workers: 30,
  jobsPerWorker: Number(process.env.PERF_JOBS_PER_WORKER || 100),
};

async function seedShopkeeper(db, { group, branch, location, owner }) {
  assert.equal(db.connectionParameters.host, "127.0.0.1", "Seed loopback stacks only");
  const run = randomUUID().slice(0, 8).toUpperCase();
  await db.query("begin");
  try {
    await db.query(
      `insert into products(id,title,sku,business_group_id,current_entity_id,current_location_id,status,category,color,price,metadata)
       select gen_random_uuid(),
         (array['Six-panel','Trucker','Snapback','Bucket','Dad'])[1+d%5]||' cap '||lpad(d::text,greatest(3,length($5::text)),'0')||' · '||c.colour,
         $4::text||'-CAP'||lpad(d::text,greatest(3,length($5::text)),'0')||'-'||c.code, $1,$2,$3,'active','Caps',c.colour,
         399+(d%7)*100,
         jsonb_build_object('business_product_code','CAP'||lpad(d::text,greatest(3,length($5::text)),'0')||'-'||c.code,'colour',c.colour,'size','Free','unit','pcs','perfFixture',$4::text)
       from generate_series(1,$5::integer) d
       cross join (values ('BLK','Black'),('NVY','Navy'),('OLV','Olive'),('RED','Red'),('WHT','White')) c(code,colour)`,
      [group, branch, location, run, SCALE.designs],
    );
    // Labelled pieces. Sold pieces keep their history row at quantity 0, as checkout does.
    await db.query(
      `insert into inventory_units(product_id,company_entity_id,location_id,status,quantity,sku,barcode,selling_price,cost_price,received_date,metadata)
       select p.id,$1,$2,case when n<=$4::integer*0.15 then 'sold' else 'in_stock' end,
         case when n<=$4::integer*0.15 then 0 else 1 end,
         p.sku,'PC'||$3::text||'-'||substr(p.sku,length($3::text)+2)||'-'||lpad(n::text,2,'0'),p.price,p.price*0.45,
         current_date-(n*17)%365,
         jsonb_build_object('physicalIdentityVersion','1','unit','pcs','pieceColour',p.color,'pieceSize','Free')
       from products p cross join generate_series(1,$4::integer) n
       where p.business_group_id=$5 and p.metadata->>'perfFixture'=$3`,
      [branch, location, run, SCALE.piecesPerVariant, group],
    );
    // One unlabelled lot for every fifth variant, the way bulk blanks are received.
    await db.query(
      `insert into inventory_units(product_id,company_entity_id,location_id,status,quantity,sku,barcode,selling_price,cost_price,received_date,metadata)
       select p.id,$1,$2,'in_stock',5+(row_number() over ())%25,p.sku,'LOT'||$3::text||'-'||substr(p.sku,length($3::text)+2),p.price,p.price*0.4,current_date-30,
         jsonb_build_object('unit','pcs')
       from products p where p.business_group_id=$4 and p.metadata->>'perfFixture'=$3 and right(p.sku,3)='BLK'`,
      [branch, location, run, group],
    );
    await db.query(
      `insert into external_parties(id,name,party_type,phone,business_group_id,metadata)
       select gen_random_uuid(),'Fictional '||(array['karigar','tailor','embroiderer'])[1+w%3]||' '||lpad(w::text,2,'0')||' '||$2::text,
         (array['karigar','tailor','embroiderer'])[1+w%3],'90000'||lpad(w::text,5,'0'),$1,
         jsonb_build_object('workTypes',jsonb_build_array((array['Stitching','Finishing','Embroidery'])[1+w%3]),'perfFixture',$2::text)
       from generate_series(1,$3::integer) w`,
      [group, run, SCALE.workers],
    );
    // Eight cap suppliers; each supplies 50 designs (250 variants) under its own article code.
    await db.query(
      `insert into external_parties(id,name,party_type,phone,business_group_id,metadata)
       select gen_random_uuid(),'Fictional Cap Supplier '||chr(64+s)||' '||$2::text,'supplier','98000'||lpad(s::text,5,'0'),$1,
         jsonb_build_object('perfFixture',$2::text,'gstStatus','Unregistered')
       from generate_series(1,8) s`,
      [group, run],
    );
    await db.query(
      `with s as (select id,row_number() over (order by name) sn from external_parties where business_group_id=$1 and party_type='supplier' and metadata->>'perfFixture'=$2::text)
       update products p set supplier_id=s.id,
         metadata=p.metadata||jsonb_build_object('supplier_item_code',p.metadata->>'business_product_code')
       from s where p.business_group_id=$1 and p.metadata->>'perfFixture'=$2::text
         and s.sn=1+(((substring(p.metadata->>'business_product_code' from 4 for position('-' in substring(p.metadata->>'business_product_code' from 4))-1))::int-1)/50)%8`,
      [group, run],
    );
    // Jobs: newest 12 per worker are active, the rest completed with an agreed rate and partial payment.
    await db.query(
      `with w as (
         select id,row_number() over (order by name) wn from external_parties where business_group_id=$1 and party_type<>'supplier' and metadata->>'perfFixture'=$4
       ), p as (
         select id,title,sku,row_number() over (order by sku) pn from products where business_group_id=$1 and metadata->>'perfFixture'=$4
       ), j as (
         select gen_random_uuid() id,w.id worker,w.wn,n,
           (select p.id from p where p.pn=1+((w.wn*131+n*17)%(select count(*) from p))) product,
           now()-((n*3.6)||' days')::interval created,
           case when n<=12 then 'active' else 'completed' end status
         from w cross join generate_series(1,$5::integer) n
       )
       insert into production_jobs(id,product_id,stage,status,business_group_id,company_entity_id,assigned_party_id,created_by,created_at,due_date,completed_at,workspace,workspace_revision)
       select j.id,j.product,'stitching',j.status,$1,$2,j.worker,$3,j.created,(j.created+interval '7 days')::date,
         case when j.status='completed' then j.created+interval '6 days' end,
         jsonb_build_object('id',j.id,'revision',3,'entity',$2::uuid,'reference','JOB-'||$4::text||'-'||lpad(j.wn::text,2,'0')||lpad(j.n::text,3,'0'),
           'worker',j.worker,'process','Stitching','source',$6::uuid,'due',to_char(j.created+interval '7 days','YYYY-MM-DD'),
           'instructions','','references','[]'::jsonb,'notes','','mode','different',
           'inputs',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'stockId',gen_random_uuid(),'productId',j.product,'name',pr.title,'code',pr.sku,'unit','pcs','quantity',20,'used',case when j.status='completed' then 20 else 0 end,'unused',0,'scrap',0,'loss',0)),
           'outputs',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'productId',j.product,'name',pr.title,'code',pr.sku,'unit','pcs','quantity',20,
             'returned',case when j.status='completed' then 20 else 0 end,'accepted',case when j.status='completed' then 19 else 0 end,'lost',0)),
           'rate',jsonb_build_object('status','agreed','rate',35,'basis','accepted','due','acceptance','approved',0,'version',1),
           'paid',case when j.status='completed' and j.n>20 then 665 else 0 end,'advanceApplied',0,
           'status',j.status,'createdAt',to_char(j.created at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'completedAt',case when j.status='completed' then to_char((j.created+interval '6 days') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
           'receiptMode','grouped','issueDate',to_char(j.created,'YYYY-MM-DD')),3
       from j join products pr on pr.id=j.product`,
      [group, branch, owner, run, SCALE.jobsPerWorker, location],
    );
    await db.query(
      `insert into production_job_events(production_job_id,event_type,actor_user_id,external_party_id,event_data,created_at)
       select j.id,e.kind,$2,j.assigned_party_id,jsonb_build_object('quantity',20),j.created_at+e.offs
       from production_jobs j cross join (values ('issue',interval '0'),('receive',interval '6 days'),('payment',interval '7 days')) e(kind,offs)
       where j.business_group_id=$1 and j.workspace->>'reference' like 'JOB-'||$3::text||'-%'
         and (e.kind='issue' or j.status='completed') and (e.kind<>'payment' or (j.workspace->>'paid')::numeric>0)`,
      [group, owner, run],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  for (const t of ["products", "inventory_units", "production_jobs", "production_job_events", "external_parties"])
    await db.query(`analyze public.${t}`);
  const counts = (
    await db.query(
      `select (select count(*) from products where business_group_id=$1)::int products,
        (select count(*) from inventory_units where company_entity_id=$2)::int stock_rows,
        (select count(*) from inventory_units where company_entity_id=$2 and status='in_stock' and quantity>0)::int available_rows,
        (select count(*) from external_parties where business_group_id=$1)::int workers,
        (select count(*) from production_jobs where business_group_id=$1)::int jobs,
        (select count(*) from production_job_events e join production_jobs j on j.id=e.production_job_id where j.business_group_id=$1)::int events`,
      [group, branch],
    )
  ).rows[0];
  const sample = (
    await db.query(
      `select u.barcode,u.product_id,p.title from inventory_units u join products p on p.id=u.product_id
       where u.company_entity_id=$1 and u.status='in_stock' and u.quantity=1 and u.barcode like 'PC'||$2::text||'-%'
       order by u.barcode desc limit 6`,
      [branch, run],
    )
  ).rows;
  const worker = (
    await db.query(
      `select id,name from external_parties where business_group_id=$1 and party_type<>'supplier' and metadata->>'perfFixture'=$2 order by name limit 1`,
      [group, run],
    )
  ).rows[0];
  const supplier = (
    await db.query(
      `select id,name from external_parties where business_group_id=$1 and party_type='supplier' and metadata->>'perfFixture'=$2 order by name limit 1`,
      [group, run],
    )
  ).rows[0];
  return { run, scale: SCALE, counts, sample, worker, supplier };
}

module.exports = { seedShopkeeper, SCALE };
