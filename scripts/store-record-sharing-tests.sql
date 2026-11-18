-- Run with psql -v ON_ERROR_STOP=1 against an isolated database with migration 088.
begin;

insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000001','alice@example.invalid'),
 ('10000000-0000-4000-8000-000000000002','bob@example.invalid');
insert into businesses(id,name) values ('10000000-0000-4000-8000-000000000003','Fixture store');
insert into user_profiles(user_id,business_id,full_name,role) values
 ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','Alice','owner'),
 ('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','Bob','manager');
insert into business_groups(id,name,auth_business_id)
 values ('10000000-0000-4000-8000-000000000004','Fixture group','10000000-0000-4000-8000-000000000003');
insert into company_entities(id,name,business_group_id) values
 ('10000000-0000-4000-8000-000000000005','Main shop','10000000-0000-4000-8000-000000000004'),
 ('10000000-0000-4000-8000-000000000006','Other shop','10000000-0000-4000-8000-000000000004');
insert into inventory_locations(id,name,company_entity_id,location_type)
 values ('10000000-0000-4000-8000-000000000007','Front','10000000-0000-4000-8000-000000000005','store');
insert into external_parties(id,name,business_group_id,party_type)
 values ('10000000-0000-4000-8000-000000000008','Fixture tailor','10000000-0000-4000-8000-000000000004','tailor');

do $test$
declare
 alice constant uuid := '10000000-0000-4000-8000-000000000001';
 bob constant uuid := '10000000-0000-4000-8000-000000000002';
 business constant uuid := '10000000-0000-4000-8000-000000000003';
 grp constant uuid := '10000000-0000-4000-8000-000000000004';
 shop constant uuid := '10000000-0000-4000-8000-000000000005';
 other_shop constant uuid := '10000000-0000-4000-8000-000000000006';
 location constant uuid := '10000000-0000-4000-8000-000000000007';
 tailor constant uuid := '10000000-0000-4000-8000-000000000008';
 sale_a uuid := gen_random_uuid();
 sale_b uuid := gen_random_uuid();
 sale_shared uuid := gen_random_uuid();
 sale_other uuid := gen_random_uuid();
 job_a uuid := gen_random_uuid();
 job_b uuid := gen_random_uuid();
 job_shared uuid := gen_random_uuid();
 purchase_draft uuid := gen_random_uuid();
 purchase_record uuid := gen_random_uuid();
 invoice jsonb := jsonb_build_object('h',jsonb_build_object('company_entity_id',shop));
 sale_page jsonb;
 job_page jsonb;
begin
 insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,status,document,updated_at) values
  (sale_a,business,grp,shop,location,alice,'active','{"document":{"lines":[{"name":"Alice private cart"}]}}',now()),
  (sale_b,business,grp,shop,location,bob,'active','{"document":{"lines":[{"name":"Bob private cart"}]}}',now()+interval '1 second'),
  (sale_shared,business,grp,shop,location,alice,'confirmed','{"document":{"lines":[]}}',now()-interval '1 second'),
  (sale_other,business,grp,other_shop,location,alice,'confirmed','{"document":{"lines":[]}}',now());
 sale_page := sales_home_page_for_actor(alice,business,grp,shop,'All','',0,1);
 assert (sale_page->>'total')::int=2 and sale_page#>>'{visits,0,id}'=sale_a::text,
  'Filter foreign drafts before counting and paging';
 sale_page := sales_home_page_for_actor(bob,business,grp,shop,'All','',0,20);
 assert (sale_page->>'total')::int=2 and sale_page#>>'{visits,0,id}'=sale_b::text
  and sale_page#>>'{visits,1,id}'=sale_shared::text, 'Bob sees his draft and the confirmed sale';
 assert (sales_home_page_for_actor(bob,business,grp,shop,'All',sale_a::text,0,20)->>'total')::int=0,
  'Searching for a foreign draft cannot reveal it';
 assert (sales_home_page(business,grp,shop,'All','',0,20)->>'total')::int=1, 'Old clients see only published sales';

 begin
  perform sales_visit_command(business,grp,bob,sale_a,0,gen_random_uuid(),'discard','{}','{"requestHash":"fixture"}','{}',true);
  raise exception 'A coworker discarded a sale draft';
 exception when raise_exception then
  if sqlerrm<>'private_draft' then raise; end if;
 end;

 perform set_config('threadflo.production_workspace','on',true);
 insert into production_jobs(id,business_group_id,company_entity_id,assigned_party_id,created_by,stage,status,workspace) values
  (job_a,grp,shop,tailor,alice,'Stitching','draft',jsonb_build_object('id',job_a,'status','draft','reference','Alice private job')),
  (job_b,grp,shop,tailor,bob,'Stitching','draft',jsonb_build_object('id',job_b,'status','draft','reference','Bob private job')),
  (job_shared,grp,shop,tailor,alice,'Stitching','active',jsonb_build_object('id',job_shared,'status','active','reference','Issued job'));
 job_page := production_home_page_for_actor(alice,grp,business,shop,'All','',0,20,true);
 assert jsonb_array_length(job_page->'drafts')=1 and job_page#>>'{drafts,0,id}'=job_a::text,
  'Production home contains only Alice drafts';
 job_page := production_worker_page_for_actor(bob,grp,business,shop,tailor,'All','Drafts','',0,20,current_date);
 assert jsonb_array_length(job_page->'jobs')=1 and job_page#>>'{jobs,0,id}'=job_b::text,
  'Worker ledger contains only Bob drafts';
 job_page := production_worker_page_for_actor(bob,grp,business,shop,tailor,'All','All','',0,20,current_date);
 assert job_page#>>'{jobs,0,id}'=job_shared::text, 'Bob can see an issued job from Alice';

 begin
  perform commit_production_workspace_v1(business,grp,bob,shop,job_a,0,gen_random_uuid(),'fixture',
   jsonb_build_object('job',jsonb_build_object('id',job_a)));
  raise exception 'A coworker updated a production draft';
 exception when raise_exception then
  if sqlerrm<>'private_draft' then raise; end if;
 end;

 insert into voucher_drafts(business_id,user_id,draft_key,saved_at,document)
  values(business,alice,'fixture',1,invoice||jsonb_build_object('id',purchase_draft));
 perform assert_purchase_draft_access(business,grp,alice,purchase_draft,shop);
 begin
  perform save_voucher_draft(business,bob,'fixture-bob',2,invoice||jsonb_build_object('id',purchase_draft,'form','pe'));
  raise exception 'A coworker could save a second copy under a private purchase UUID';
 exception when raise_exception then
  if sqlerrm<>'private_draft' then raise; end if;
 end;
 begin
  perform share_post_purchase(business,grp,bob,invoice||jsonb_build_object('id',purchase_draft),'{}',true);
  raise exception 'A coworker could publish a purchase draft';
 exception when raise_exception then
  if sqlerrm<>'private_draft' then raise; end if;
 end;
 insert into purchase_entries(id,business_group_id,company_entity_id,created_by,status)
  values(purchase_record,grp,shop,alice,'received');
 insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by)
  values(business,purchase_draft,grp,purchase_record,invoice,'[]','received',alice);
 assert transition_purchase_invoice(business,grp,bob,purchase_draft,'receive',invoice,'{}',true)->>'purchaseId'=purchase_record::text,
  'A second authorized account can reopen a durable receipt';
 begin
  perform assert_purchase_draft_access(business,grp,bob,purchase_draft,other_shop);
  raise exception 'A recorded receipt could be reopened using another branch';
 exception when raise_exception then
  if sqlerrm<>'branch_permission_denied' then raise; end if;
 end;

 insert into draft_purchases(business_id,created_by) values (business,alice),(business,bob);
 insert into vision_documents(business_id,kind,document_hash,files,uploaded_by)
  values (business,'purchase_invoice','same-source','[]',alice),(business,'purchase_invoice','same-source','[]',bob);
end $test$;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $test$
begin
 assert (select count(*) from draft_purchases)=1, 'Direct draft query must enforce ownership';
 assert (select count(*) from vision_documents)=1, 'Identical uploads remain private to each account';
 assert not has_function_privilege(current_user,'sales_home_page_for_actor(uuid,uuid,uuid,uuid,text,text,integer,integer)','execute'),
  'A browser cannot request a projection as another actor';
end $test$;
rollback;
