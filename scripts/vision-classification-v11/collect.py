"""Public CC-licensed expansion. No provider inference; retains source/rights receipts."""
import argparse,json,pathlib,urllib.request,urllib.parse,hashlib,re,html,time,concurrent.futures
p=argparse.ArgumentParser();p.add_argument('--out',required=True);args=p.parse_args();out=pathlib.Path(args.out);(out/'metadata').mkdir(parents=True,exist_ok=True);(out/'images').mkdir(exist_ok=True)
baseline=pathlib.Path(__file__).resolve().parents[2]/'docs/vision/classification/benchmark/manifest.frozen.json';old=json.loads(baseline.read_text());seen_ids={x['source_record_id'] for x in old['products']};seen_sha={f['sha256'] for x in old['products'] for f in x['photos']};errors=[]
def fetch(url):
 assert urllib.parse.urlparse(url).hostname in ['commons.wikimedia.org','upload.wikimedia.org','thumb.wikimedia.org']
 req=urllib.request.Request(url,headers={'User-Agent':'Threadflo-cap-visual-research/1.1 (licensed public photos; no training)'})
 with urllib.request.urlopen(req,timeout=35) as r:
  b=r.read(9_000_001)
  if len(b)>9_000_000:raise ValueError('response_size_limit')
  return b
def api(q):
 url='https://commons.wikimedia.org/w/api.php?'+urllib.parse.urlencode(q|{'format':'json'});key=hashlib.sha256(url.encode()).hexdigest();file=out/'metadata'/(key+'.json')
 if file.exists():return json.loads(file.read_text())
 time.sleep(.25);d=json.loads(fetch(url));file.write_text(json.dumps(d,indent=2)+'\n');return d
categories=['Promotional baseball caps','New Era 59Fifty','Snapback hats','Navy ball caps','Military baseball caps','Under Armour baseball caps','Baseball caps by color','Baseball caps by country','Trucker hats']
for c in list(categories):
 if 'by ' not in c:continue
 try:
  d=api({'action':'query','list':'categorymembers','cmtitle':'Category:'+c,'cmtype':'subcat','cmlimit':'100'});categories += [x['title'][9:] for x in d.get('query',{}).get('categorymembers',[])]
 except Exception as e:errors.append({'category':c,'stage':'discovery','error':str(e)})
pages={};receipts=[]
for c in dict.fromkeys(categories):
 try:
  q={'action':'query','generator':'categorymembers','gcmtitle':'Category:'+c,'gcmtype':'file','gcmlimit':'200','prop':'imageinfo','iiprop':'url|extmetadata|size','iiurlwidth':'1000'};continuation={}
  for part in range(5):
   d=api(q|continuation)
   for k,row in d.get('query',{}).get('pages',{}).items():
    if row.get('imageinfo'):row['category']=c;pages[k]=row
   if not d.get('continue'):break
   continuation=d['continue']
  receipts.append({'category':c,'candidate_rows':len(d.get('query',{}).get('pages',{}))})
 except Exception as e:errors.append({'category':c,'stage':'metadata','error':str(e)})
def plain(s):return html.unescape(re.sub('<[^>]+>',' ',s)).strip()
eligible=[]
for row in pages.values():
 info=row['imageinfo'][0];meta=info.get('extmetadata',{});lic=plain(meta.get('LicenseShortName',{}).get('value',''));title=row['title'][5:]
 if 'commons:'+str(row['pageid']) in seen_ids:continue
 if not re.match(r'CC BY(?:-SA)? [1-4]|CC0|Public domain',lic) or re.search('NC|ND',lic):continue
 if not re.search(r'\.(jpe?g|png)$',title,re.I) or not info.get('thumburl'):continue
 if re.search(r'(?:logo|flag|diagram|drawing|icon|coat of arms|map|symbol|vector|Cap collection|caps collection|caps on)',title,re.I):continue
 if min(info.get('width',0),info.get('height',0))<200:continue
 eligible.append((row,info,meta,lic))
eligible.sort(key=lambda x:hashlib.sha256(str(x[0]['pageid']).encode()).hexdigest())
def download(item):
 row,info,meta,lic=item;rid='commons:'+str(row['pageid']);cached=out/'metadata'/('object-'+str(row['pageid'])+'.json')
 if cached.exists():return json.loads(cached.read_text())
 try:
  time.sleep(.35);b=fetch(info['thumburl']);sha=hashlib.sha256(b).hexdigest()
  if sha in seen_sha:return None
  file='images/'+sha+('.png' if row['title'].lower().endswith('.png') else '.jpg');(out/file).write_bytes(b)
  record={'source_record_id':rid,'title':plain(row['title'][5:]),'source_url':info['descriptionurl'],'source_category':row['category'],'source_caption':plain(meta.get('ImageDescription',{}).get('value','')),'unit':'Wikimedia Commons','photos':[{'file':file,'sha256':sha,'bytes':len(b),'source_url':info['thumburl'],'license':lic,'license_url':meta.get('LicenseUrl',{}).get('value',''),'creator':plain(meta.get('Artist',{}).get('value','')),'credit':plain(meta.get('Credit',{}).get('value',''))}],'labels_authority':'source_metadata_only; no visual ground truth','admission':'pending'}
  cached.write_text(json.dumps(record,indent=2)+'\n');return record
 except Exception as e:errors.append({'source':rid,'stage':'download','error':str(e)});return None
products=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
 for r in pool.map(download,eligible[:230]):
  if r and r['photos'][0]['sha256'] not in {p['photos'][0]['sha256'] for p in products}:products.append(r)
for i,r in enumerate(products,1):r['candidate_id']='N'+str(i).zfill(3)
(out/'expansion.proposed.json').write_text(json.dumps({'status':'pending_visual_admission','products':products,'metadata_receipts':receipts,'errors':errors,'eligible_before_download':len(eligible),'rule':'Exact original-baseline source IDs and bytes excluded. Stable source-ID hash order. Source-object/design grouping and image admission remain required before any held-out inference.'},indent=2)+'\n')
print(json.dumps({'new_candidates':len(products),'errors':len(errors),'categories':len(categories)}))
