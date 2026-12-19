"""Extend the museum roster with licensed modern cap photos. No inference."""
from pathlib import Path
import argparse,concurrent.futures,hashlib,html,json,re,urllib.request,urllib.parse,datetime,time
parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);args=parser.parse_args();out=Path(args.output)
def fetch(url):
 assert urllib.parse.urlparse(url).hostname in ['commons.wikimedia.org','upload.wikimedia.org','thumb.wikimedia.org']
 with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Threadflo-public-cap-classification/1.0 (research; no training)'}),timeout=30) as r:
  b=r.read(9_000_001)
  if len(b)>9_000_000:raise ValueError('size_limit')
  return b
previous=json.loads((out/'manifest.proposed.json').read_text())
museum=out/'museum-roster.proposed.json'
if not museum.exists():museum.write_text(json.dumps(previous,indent=2)+'\n')
old=json.loads(museum.read_text())
existing={p['source_record_id']:p for p in previous['products']}
recent_rate_limited={e['file'] for e in previous.get('commons_errors',[]) if '429' in e.get('error','') and 'file' in e}
products=[]
for p in old['products']:
 if re.search(r'baseball cap|newsboy cap|suede cap with tri',p['title'],re.I):products.append(p)
pages={};queries=[];errors=[]
for category in ['Baseball caps','Trucker hats','Snapback caps','Five-panel caps']:
 params={'action':'query','generator':'categorymembers','gcmtitle':'Category:'+category,'gcmtype':'file','gcmlimit':'200','prop':'imageinfo','iiprop':'url|extmetadata|size','iiurlwidth':'800','format':'json'}
 cache=out/'metadata'/('commons-'+hashlib.sha256(category.encode()).hexdigest()[:10]+'.json')
 try:
  doc=json.loads(cache.read_text()) if cache.exists() else json.loads(fetch('https://commons.wikimedia.org/w/api.php?'+urllib.parse.urlencode(params)))
  cache.write_text(json.dumps(doc,indent=2)+'\n');queries.append({'category':category,'files':len(doc.get('query',{}).get('pages',{}))})
  for k,p in doc.get('query',{}).get('pages',{}).items():
   p['source_category']=category;pages[k]=p
  continuation=doc.get('continue')
  for part in range(2,5):
   if not continuation:break
   part_cache=out/'metadata'/(cache.stem+'-part'+str(part)+'.json')
   more=json.loads(part_cache.read_text()) if part_cache.exists() else json.loads(fetch('https://commons.wikimedia.org/w/api.php?'+urllib.parse.urlencode(params|continuation)))
   part_cache.write_text(json.dumps(more,indent=2)+'\n')
   for k,p in more.get('query',{}).get('pages',{}).items():
    if p.get('imageinfo'):p['source_category']=category;pages[k]=p
   continuation=more.get('continue')
 except Exception as e:errors.append({'category':category,'error':str(e)})
def plain(s):return html.unescape(re.sub('<[^>]+>',' ',s)).strip()
eligible=[]
for row in pages.values():
 info=(row.get('imageinfo') or [{}])[0];meta=info.get('extmetadata',{});license=meta.get('LicenseShortName',{}).get('value','')
 if not re.match(r'CC BY(?:-SA)? [1-4]|CC0|Public domain',license) or re.search('NC|ND',license):continue
 if not re.search(r'\.(?:jpe?g|png)$',row['title'],re.I):continue
 if re.search(r'flag|collection|caps on|logo\.png|icon|diagram|drawing|coat of arms|screenshot',row['title'],re.I):continue
 if not info.get('thumburl'):continue
 eligible.append((row,info,meta,license))
eligible.sort(key=lambda x:hashlib.sha256(str(x[0]['pageid']).encode()).hexdigest())
def download(item):
 row,info,meta,license=item
 if 'commons:'+str(row['pageid']) in existing:return existing['commons:'+str(row['pageid'])]
 if row['title'] in recent_rate_limited:return None # Preserve 429; no blind immediate retry.
 try:
  time.sleep(.3)
  b=fetch(info['thumburl']);sha=hashlib.sha256(b).hexdigest();file='images/'+sha+('.png' if row['title'].lower().endswith('.png') else '.jpg');(out/file).write_bytes(b)
  title=plain(row['title'][5:]);caption=plain(meta.get('ImageDescription',{}).get('value',''));source=info['descriptionurl']
  photo={'file':file,'sha256':sha,'bytes':len(b),'media_id':str(row['pageid']),'source_url':info['thumburl'],'license':license,'license_url':meta.get('LicenseUrl',{}).get('value',''),'creator':plain(meta.get('Artist',{}).get('value','')),'credit':plain(meta.get('Credit',{}).get('value','')),'license_evidence':{'source_page':source,'license':license},'view':'unverified','view_label_authority':'none'}
  labels={}
  if row['source_category']=='Baseball caps':labels['cap.headwear_type']={'value':'baseball_cap','authority':'source_catalogue_category','support':'Wikimedia Commons category: Baseball caps','photo_visibility':'not_independently_labelled'}
  if row['source_category']=='Trucker hats':labels['cap.back.construction']={'value':'mesh','authority':'source_catalogue_category','support':'Wikimedia Commons category: Trucker hats','photo_visibility':'not_independently_labelled'}
  text=caption+' '+title
  for key,value,pattern in [('cap.visor.shape','flat',r'flat[ -](?:brim|bill|visor)'),('cap.visor.shape','curved',r'curved[ -](?:brim|bill|visor)'),('cap.panel_count','5',r'five[ -]panel|5[ -]panel')]:
   m=re.search(pattern,text,re.I)
   if m:labels[key]={'value':value,'authority':'source_caption','support':text[max(0,m.start()-60):m.end()+120],'photo_visibility':'not_independently_labelled'}
  return {'title':title,'source_record_id':'commons:'+str(row['pageid']),'source_url':source,'unit':'Wikimedia Commons','photos':[photo],'reference_attributes':labels,'human_visual_labels':False,'prior_development_example':'not_yet_audited','source_caption':caption,'source_category':row['source_category']}
 except Exception as e:errors.append({'file':row['title'],'error':type(e).__name__+': '+str(e)});return None
seen={p['photos'][0]['sha256'] for p in products}
with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
 for p in pool.map(download,eligible[:170]):
  if not p or p['photos'][0]['sha256'] in seen:continue
  seen.add(p['photos'][0]['sha256']);products.append(p)
  if len(products)>=90:break
for i,p in enumerate(products,1):p['id']='P'+str(i).zfill(3);p['split']='calibration' if i in [1,8,12] else 'evaluation'
old.update({'products':products,'commons_collection_receipts':queries,'commons_errors':errors,'frozen_at':None,'status':'proposed_pending_image_admission','requested_products':50,'source':'Smithsonian CC0 + licensed Wikimedia Commons public-photo pilot. No Palitu data.','selection_rule':'Seven museum brimmed-cap objects with documented independent views, then stable source-record hash order of licensed Commons files. Admission excludes illustrations, groups, near-duplicates and unusable photos before final freeze.'})
(out/'manifest.proposed.json').write_text(json.dumps(old,indent=2)+'\n')
print(json.dumps({'candidate_products':len(products),'photos':sum(len(p['photos']) for p in products),'queries':queries,'errors':len(errors)}))
