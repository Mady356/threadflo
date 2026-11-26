#!/usr/bin/env python3
"""Frozen-source disposable closeout evidence; no hosted credentials accepted."""
import datetime, hashlib, json, os, pathlib, shutil, subprocess, time
OUT=pathlib.Path('/private/tmp/threadflo-security/docs/security/evidence/disposable-closeout')
SEC=pathlib.Path('/private/tmp/threadflo-closeout-security-test')
INT=pathlib.Path('/private/tmp/threadflo-closeout-integration-test')
def sha(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def git(repo,arg): return subprocess.check_output(['git','rev-parse',arg],cwd=repo,text=True).strip()
def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
env=dict(os.environ)
for k in list(env):
 if 'SUPABASE' in k or 'DATABASE_URL' in k or k.startswith('P15_') or k.startswith('POST_PHASE7_AUTH') or (k.startswith('THREADFLO_') and '_TEST_' in k): env.pop(k,None)
env.update(PATH='/opt/homebrew/opt/postgresql@17/bin:'+env.get('PATH',''),PYTHONDONTWRITEBYTECODE='1',NEXT_TELEMETRY_DISABLED='1')
checks=[
 (SEC,['npm','run','test:security:stock-db'],'PR37 security-only candidate on fresh native PG17'),
 (SEC,['npm','run','test:ops-security'],'PR37 source regression'),
 (SEC,['npm','run','test:inventory'],'PR37 inventory integrity'),
 (SEC,['npm','run','test:purchase-source'],'PR37 Purchase source contracts'),
 (SEC,['npm','run','test:production:planning'],'PR37 Production planning contracts'),
 (SEC,['npm','run','test:sales:catalogue'],'PR37 Sales catalogue'),
 (SEC,['npm','run','test:sales:legacy'],'PR37 legacy Sales unit/workspace regression'),
 (SEC,['npx','tsc','--noEmit'],'PR37 TypeScript'),
 (INT,['npm','run','test:integration:operational'],'PR38 additional integration; full 142-migration disposable schema; nested exact Production and connected Sales'),
 (INT,['npm','run','test:production:contracts'],'PR38 additional integrated Production contracts'),
 (INT,['npm','run','test:sales:v2'],'PR38 additional integrated Sales V2 regressions'),
 (INT,['node','--import','tsx','scripts/post-phase7-reconciliation.ts'],'PR38 additional reconciliation; target-shaped native clone, not hosted restore'),
]
report={'startedAt':now(),'executor':'closeout_regressions independent delegated agent','scope':'Every database write is in fresh self-created 127.0.0.1 PostgreSQL17 clusters; no Docker/hosted writes/merchant rows. Platform Auth/Storage stand-ins and vector real[] domain remain explicit limits.','postgresBinaryVersion':subprocess.check_output(['postgres','--version'],env=env,text=True).strip(),'sources':{},'results':[]}
for repo in [SEC,INT]:
 report['sources'][str(repo)]={'head':git(repo,'HEAD'),'tree':git(repo,'HEAD^{tree}'),'initialStatus':subprocess.check_output(['git','status','--short'],cwd=repo,text=True),'packageSha256':sha(repo/'package.json')}
report['primarySourceHashes']={str(p.relative_to(repo)):sha(p) for repo,files in [(SEC,['scripts/production-stock-security-tests.ts','scripts/security-pg17-harness.ts','supabase/migrations/20261124064921_production_stock_security_remediation.sql']),(INT,['scripts/integration-operational-regression-tests.ts','scripts/vision-real-schema-harness.ts','scripts/post-phase7-reconciliation.ts','scripts/sales-connected-tests.ts','scripts/production-workspace-tests.ts'])] for p in [repo/f for f in files]}
def save(): (OUT/'results.json').write_text(json.dumps(report,indent=2)+'\n')
for i,(repo,args,label) in enumerate(checks,1):
 log=OUT/(f'{i:02d}-'+'-'.join(args).replace(':','_').replace('/','_')+'.log')
 started=now(); t=time.monotonic(); current=dict(env)
 if i==9: current['POST_PHASE7_OPERATIONAL_RESULTS_PATH']=str(OUT/'operational-child-results.json')
 if i==12: current['THREADFLO_RECONCILIATION_SECURITY_SQL']=str(SEC/'supabase/migrations/20261124064921_production_stock_security_remediation.sql')
 print('RUN',i,label,flush=True)
 with log.open('wb') as stream: code=subprocess.call(args,cwd=repo,env=current,stdout=stream,stderr=subprocess.STDOUT)
 body=log.read_text(errors='replace')
 result={'index':i,'label':label,'cwd':str(repo),'command':args,'sourceHead':git(repo,'HEAD'),'startedAt':started,'durationSeconds':round(time.monotonic()-t,3),'exitCode':code,'status':'PASS' if code==0 else ('BLOCKED' if code==2 and 'BLOCKED' in body else 'FAIL'),'log':log.name,'logSha256':sha(log)}
 if code: result['failureTail']=body.splitlines()[-20:]
 report['results'].append(result); save(); print(result['status'],i,f"{result['durationSeconds']}s",flush=True)
 if i==1 and (SEC/'docs/security/evidence/native-stock-security-results.json').exists(): shutil.copyfile(SEC/'docs/security/evidence/native-stock-security-results.json',OUT/'native-stock-security-results.json')
 if i==12:
  for name in ['migration-reconciliation-plan.json','migration-reconciliation.json','migration-reconciliation-connected.log']:
   p=INT/'docs/integration/evidence'/name
   if p.exists(): shutil.copyfile(p,OUT/name)
report['completedAt']=now();report['copiedResultHashes']={p.name:sha(p) for p in OUT.iterdir() if p.name not in ['results.json','verification-runner.py']};save()
print('COMPLETE',json.dumps([{'index':r['index'],'status':r['status']} for r in report['results']]),flush=True)
raise SystemExit(1 if any(r['status']!='PASS' for r in report['results']) else 0)
