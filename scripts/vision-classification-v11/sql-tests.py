"""Ephemeral local PostgreSQL test. Never connects to Supabase or reads merchant credentials."""
import pathlib,tempfile,subprocess,json,concurrent.futures,os
R=pathlib.Path(tempfile.mkdtemp(prefix='threadflo-visual-pg-',dir='/private/tmp'));port='55439';W=pathlib.Path(__file__).resolve().parents[2];logs=[];started=False
def run(args,**kw):return subprocess.run(args,text=True,capture_output=True,**kw)
def sql(s,ok=True):
 p=run(['psql','-h',str(R),'-p',port,'-d','postgres','-v','ON_ERROR_STOP=1','-At','-c',s]);
 if ok and p.returncode:raise Exception(p.stderr)
 return p
try:
 p=run(['initdb','-D',str(R/'db'),'-A','trust','--no-locale']);assert p.returncode==0,p.stderr
 p=run(['pg_ctl','-D',str(R/'db'),'-l',str(R/'postgres.log'),'-o',f'-k {R} -p {port} -h 127.0.0.1','-w','start']);assert p.returncode==0,p.stderr;started=True
 sql('create role anon;create role authenticated;create role service_role;create table public.clothing_profiles(id uuid primary key,business_id uuid,entity_id uuid);')
 migration=(W/'supabase/migrations/20261212083404_visual_classification_readiness.sql').read_text();sql(migration)
 b='00000000-0000-4000-8000-000000000001';e='00000000-0000-4000-8000-000000000002';p='00000000-0000-4000-8000-000000000003';sql(f"insert into clothing_profiles values('{p}','{b}','{e}');insert into visual_classification_budgets(epoch,provider,limit_micros,prepaid_snapshot_micros)values('test','typesafe',11020,10000000);")
 def receipt(k,status='intent',**extras):return json.dumps(dict(key=k,status=status,modelRequested='jev-1.14.0',request={'images':[],'questions':{},'preprocessing':'test','endpoint':'test'},**extras))
 def reserve(i):
  key=f'{(1 if i<8 else i):064x}';r=receipt(key);return sql(f"set role service_role;select public.reserve_visual_classification('test','{b}','{e}','{p}','{r}'::jsonb);",False)
 with concurrent.futures.ThreadPoolExecutor(max_workers=16)as pool:res=list(pool.map(reserve,range(16)))
 count=int(sql('select count(*) from visual_classification_requests;').stdout);assert count==4,count
 assert sql('select held_micros=11012 and spent_micros=0 from visual_classification_budgets;').stdout.strip()=='t'
 assert sql('set role anon;select * from visual_classification_requests;',False).returncode
 assert sql("set role service_role;update visual_classification_requests set held_micros=0;",False).returncode
 assert sql(f"set role service_role;select reserve_visual_classification('test','{e}','{e}','{p}','{receipt('f'*64)}');",False).returncode
 key=sql('select request_key from visual_classification_requests order by request_key limit 1;').stdout.strip()
 checkpoint=receipt(key,httpStatus=200,raw='provider response saved',requestId='receipt-001')
 sql(f"set role service_role;select save_visual_classification('test','{b}','{e}','{p}','{checkpoint}',true);")
 done=receipt(key,'completed',modelReported='jev-1.14.0',inputTokens=1000,outputTokens=2,requestId='receipt-001')
 sql(f"set role service_role;select save_visual_classification('test','{b}','{e}','{p}','{done}',false);")
 assert sql('select held_micros=8259 and spent_micros=42 from visual_classification_budgets;').stdout.strip()=='t'
 assert sql(f"set role service_role;select save_visual_classification('test','{b}','{e}','{p}','{receipt(key)}',false);",False).returncode
 other=sql(f"select request_key from visual_classification_requests where request_key<>'{key}' limit 1;").stdout.strip();error=receipt(other,'unknown_dispatch')
 sql(f"set role service_role;select save_visual_classification('test','{b}','{e}','{p}','{error}',false);")
 assert sql('select held_micros=8259 from visual_classification_budgets;').stdout.strip()=='t'
 sql(f"set role service_role;select reconcile_visual_classification('test','{b}','{e}','{p}','{other}','provider-confirmed-zero',0,'Provider receipt confirms zero charge');")
 assert sql('select held_micros=5506 and spent_micros=42 from visual_classification_budgets;').stdout.strip()=='t'
 assert sql(f"set role service_role;select reconcile_visual_classification('test','{b}','{e}','{p}','{other}','id',0,'Cannot reconcile twice');",False).returncode
 grant=f"insert into visual_processing_grants(business_id,entity_id,profile_id,provider,purpose,source_sha256,approved_by,approved_at,expires_at)values('{e}','{e}','{p}','typesafe','product_visual_classification','{'a'*64}','{b}',now(),now()+interval '1 hour');"
 assert sql(grant,False).returncode
 print(json.dumps({'status':'passed','migration':'local only, not applied hosted','concurrentProcesses':16,'reservations':count,'checks':['aggregate ceiling','cross-tenant denial','anon denial','direct service-role mutation denied','durable checkpoint','exact usage settlement','terminal immutability','uncertain dispatch hold','evidence-backed reconciliation','duplicate reconciliation denied','processing-grant profile scope']},indent=2))
finally:
 if started:
  stopped=run(['pg_ctl','-D',str(R/'db'),'-w','stop']);assert stopped.returncode==0,stopped.stderr
