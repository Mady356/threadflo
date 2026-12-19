"""Only recognized unused reproducible build outputs may be removed. Source, DBs, evidence and weights excluded."""
import pathlib,subprocess,json,os,sys,datetime
W=pathlib.Path(__file__).resolve().parents[2];R=pathlib.Path(sys.argv[1]);main=pathlib.Path('/Users/maadhavangupta/Downloads/CS/threadflo');codex=pathlib.Path('/Users/maadhavangupta/.codex/worktrees');roots=[main,codex,W,pathlib.Path('/Users/maadhavangupta/.cache/huggingface'),pathlib.Path('/Users/maadhavangupta/.cache/torch'),pathlib.Path('/Users/maadhavangupta/Downloads/CS/threadflo-founder')]
def kb(p):
 x=subprocess.run(['du','-sk',str(p)],capture_output=True,text=True);return int(x.stdout.split()[0]) if x.returncode==0 else None
def state():return {'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'allocatedKiB':{str(p):kb(p)for p in roots if p.exists()},'scope':'disjoint named roots; main includes .claude worktrees; excludes unknown other projects'}
file=R/'storage-audit.json';existing=json.loads(file.read_text())if file.exists()else None
before=existing['before']if existing else state()
# lsof provides names and current directories, never command arguments or environment values.
p=subprocess.run(['lsof','-nP','-Fpcfn'],capture_output=True,text=True);proc={};opened=[]
if p.returncode!=0:raise RuntimeError('Process inventory incomplete; no cleanup is permitted')
for line in p.stdout.splitlines():
 if line.startswith('p'):proc={'pid':line[1:]}
 elif line.startswith('c'):proc['comm']=line[1:]
 elif line.startswith('f'):proc['fd']=line[1:]
 elif line.startswith('n')and line[1:].startswith('/'):opened.append(proc|{'path':line[1:]})
projects=[main,W]+[x for root in [main/'.claude/worktrees',codex]if root.exists()for x in root.iterdir()if x.is_dir()]
candidates=[]
for project in projects:
 for x in project.iterdir():
  if x.is_dir()and x.name.startswith('.next'):
   markers=[f for f in ['BUILD_ID','build-manifest.json','app-build-manifest.json','cache','server']if(x/f).exists()]
   if not markers:continue
   blockers=[v for v in opened if v.get('comm','').lower().startswith(('node','next','npm'))and(v['path'].startswith(str(x)+'/')or v.get('fd')=='cwd'and pathlib.Path(v['path'])==project)]
   db=[]
   for root,dirs,files in os.walk(x):
    for f in files:
     if f.endswith(('.db','.sqlite','.sqlite3','.mdb')):db.append(str(pathlib.Path(root)/f))
   tracked=subprocess.run(['git','ls-files','--',str(x)],cwd=project,text=True,capture_output=True).stdout.strip()
   candidates.append({'path':str(x),'kind':'Next generated build','allocatedKiB':kb(x),'markers':markers,'blockingProcesses':[{'pid':b['pid'],'comm':b.get('comm'),'reason':'open output or server project cwd'}for b in blockers],'databaseFiles':db,'trackedFiles':bool(tracked),'safe':not blockers and not db and not tracked})
 # Cargo incremental cache only; retain binaries and required complete target outputs.
 for x in [project/'bridge-agent/src-tauri/target/debug/incremental',project/'bridge-desktop/src-tauri/target/debug/incremental']:
  if not x.is_dir():continue
  blockers=[v for v in opened if v.get('comm','').lower().startswith(('cargo','rustc'))and(v['path'].startswith(str(project)))]
  candidates.append({'path':str(x),'kind':'Rust incremental compiler cache','allocatedKiB':kb(x),'blockingProcesses':[{'pid':v['pid'],'comm':v.get('comm')}for v in blockers],'databaseFiles':[],'trackedFiles':False,'safe':not blockers})
report={'before':before,'auditAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'candidates':candidates,'reclaimedKiB':existing.get('reclaimedKiB',0)if existing else 0,'removed':existing.get('removed',[])if existing else [],'preserved':['all source/uncommitted work and active worktrees','required model weights and source trees','unique benchmark photos/raw receipts/evidence','credentials and private configuration','databases, .research-local and recovery points','active dependency and browser installations'],'approvalCandidates':['.research-local and .threadflo-local database copies: retained; owner review required','data/datasets and apparently duplicate model/dependency trees: retained; no proven redundancy']}
if '--clean' in sys.argv:
 import shutil
 for c in candidates:
  if not c['safe']:continue
  path=pathlib.Path(c['path']);assert (path.name.startswith('.next')or path.parts[-3:]==('target','debug','incremental'))and path.resolve()!=project
  shutil.rmtree(path);report['removed'].append(c);report['reclaimedKiB']+=c['allocatedKiB']or 0
 report['after']=state();report['removedDirectoryKiB']=report['reclaimedKiB'];report['allocationReductionKiB']=sum(v or 0 for v in report['before']['allocatedKiB'].values())-sum(v or 0 for v in report['after']['allocatedKiB'].values());report['accountingNote']='reclaimedKiB is the historical sum of removed directory measurements and can double-count shared files; allocationReductionKiB is the measured root-level difference.'
file.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'candidates':len(candidates),'safeKiB':sum(c['allocatedKiB']or 0 for c in candidates if c['safe']),'blocked':sum(not c['safe']for c in candidates),'reclaimedKiB':report['reclaimedKiB'],'removed':len(report['removed']),'before':before,'after':report.get('after')},indent=2))
