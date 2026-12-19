"""Collect Smithsonian CC0 objects and photos; never calls an inference provider.
Metadata/specification labels are separate from visual visibility and human labels.
"""
import argparse, concurrent.futures, datetime, hashlib, html, json, re, time, urllib.parse, urllib.request
from pathlib import Path

parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--products',type=int,default=50);parser.add_argument('--bulk-nmaahc',action='store_true')
args=parser.parse_args();out=Path(args.output);out.mkdir(parents=True,exist_ok=True)
for name in ['metadata','images']: (out/name).mkdir(exist_ok=True)
def fetch(url,max_bytes=8_000_000):
    assert urllib.parse.urlparse(url).hostname in ['api.si.edu','ids.si.edu','smithsonian-open-access.s3-us-west-2.amazonaws.com']
    with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Threadflo-public-research/1.0'}),timeout=30) as r:
        b=r.read(max_bytes+1)
        if len(b)>max_bytes:raise ValueError('size_limit')
        return b
records={};collection=[]
bulk=[]
if args.bulk_nmaahc:
    full=out/'metadata'/'bulk-cap-records.json'
    if full.exists():bulk=json.loads(full.read_text())
    else:
        base='https://smithsonian-open-access.s3-us-west-2.amazonaws.com/metadata/edan/nmaahc/'
        urls=fetch(base+'index.txt').decode().splitlines()
        def read_shard(url):
            data=fetch(url,5_000_000)
            return [r for line in data.splitlines() if (r:=json.loads(line)).get('type')=='edanmdm' and re.search(r'\bcaps?\b',r.get('title',''),re.I)]
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            for i,rows in enumerate(pool.map(read_shard,urls),1):
                bulk.extend(rows)
                if i%32==0:print(json.dumps({'metadata_shards':i,'cap_title_records':len(bulk)}),flush=True)
        full.write_text(json.dumps(bulk,indent=2)+'\n')
for query in (['official_nmaahc_bulk'] if args.bulk_nmaahc else ['"baseball cap"','trucker cap','snapback','"cap" AND online_media_type:Images']):
    cache=out/'metadata'/('search-'+hashlib.sha256(query.encode()).hexdigest()[:10]+'.json')
    if query=='official_nmaahc_bulk':doc={'status':200,'response':{'rows':bulk,'rowCount':len(bulk)}}
    elif cache.exists():doc=json.loads(cache.read_text())
    else:
        url='https://api.si.edu/openaccess/api/v1.0/search?'+urllib.parse.urlencode({'api_key':'DEMO_KEY','q':query,'rows':200})
        try:doc=json.loads(fetch(url,20_000_000));cache.write_text(json.dumps(doc,indent=2)+'\n')
        except Exception as e:collection.append({'query':query,'error':str(e)});continue
    collection.append({'query':query,'status':doc.get('status'),'total':doc.get('response',{}).get('rowCount'),'cache':str(cache.relative_to(out))})
    for row in doc.get('response',{}).get('rows',[]):
        title=html.unescape(row.get('title',''))
        if not re.search(r'\bcaps?\b',title,re.I) or re.search(r'photograph|portrait|negative|bottle|cap gun|cap badge|capping|watch cap|shower|nurse|swim|helmet|bathing|pistol|crystal|radiator',title,re.I):continue
        content=row.get('content',{});media=content.get('descriptiveNonRepeating',{}).get('online_media',{}).get('media',[])
        valid=[m for m in media if m.get('type')=='Images' and m.get('usage',{}).get('access')=='CC0' and m.get('idsId')]
        if valid:records[row['id']]=row|{'allowed_media':valid,'title':title}
    print(json.dumps({'query':query,'eligible_records_so_far':len(records)}),flush=True)

def labels(record):
    c=record['content'];f=c.get('freetext',{});title=record['title']
    # Keep exact catalogue passages and distinguish supplied product facts from visible evidence.
    notes=[html.unescape(x['content']) for x in f.get('notes',[]) if x.get('content')]
    text=' '.join([title]+notes)
    found={}
    def put(key,value,pattern):
        m=re.search(pattern,text,re.I)
        if m:found[key]={'value':value,'authority':'catalogue_specification','support':text[max(0,m.start()-70):min(len(text),m.end()+150)],'photo_visibility':'not_independently_labelled'}
    put('cap.headwear_type','baseball_cap',r'baseball cap')
    put('cap.headwear_type','flat_cap',r'flat cap|newsboy cap')
    for value,pat in [('flat_embroidery',r'embroider(?:ed|y)'),('print',r'(?:screen[ -]?printed|printed (?:design|graphic|letter|word|text))')]:
        if re.search(pat,text,re.I):
            found.setdefault('cap.decoration.technique',{'value':[],'authority':'catalogue_specification','support':text[:1800],'photo_visibility':'not_independently_labelled'})['value'].append(value)
    for value,pat in [('plastic_snap',r'plastic (?:snap|adjustable)|snapback|snap[ -]back'),('metal_buckle',r'metal buckle|buckle closure'),('hook_and_loop',r'velcro|hook[ -]and[ -]loop'),('elastic',r'elastic (?:band|back|closure)')]:
        if re.search(pat,text,re.I):found.setdefault('cap.closure',{'value':[],'authority':'catalogue_specification','support':text[:1800],'photo_visibility':'not_independently_labelled'})['value'].append(value)
    for n in range(4,9):put('cap.panel_count',str(n),rf'\b{n}[ -]panel|\b'+{4:'four',5:'five',6:'six',7:'seven',8:'eight'}[n]+r'[ -]panel')
    for value,pat in [('flat',r'flat (?:brim|bill|visor)'),('curved',r'curved (?:brim|bill|visor)')]:put('cap.visor.shape',value,pat)
    materials=f.get('physicalDescription',[])
    if materials:found['cap.material.name']={'value':'; '.join(x.get('content','') for x in materials),'authority':'catalogue_specification','support':materials,'photo_visibility':'metadata_only'}
    return found

ordered=sorted(records.values(),key=lambda r:(-min(len(r['allowed_media']),3),hashlib.sha256(r['id'].encode()).hexdigest()))
products=[];errors=[];seen=set()
def images_for(record):
    photos=[];local_seen=set()
    for m in record['allowed_media'][:4]:
        media_id=m['idsId'];url='https://ids.si.edu/ids/deliveryService?'+urllib.parse.urlencode({'id':media_id,'max_w':800})
        try:
            b=fetch(url);sha=hashlib.sha256(b).hexdigest()
            if sha in local_seen:continue
            local_seen.add(sha);file='images/'+sha+'.jpg';p=out/file
            if not p.exists():p.write_bytes(b)
            photos.append({'file':file,'sha256':sha,'bytes':len(b),'media_id':media_id,'source_url':url,'license':'CC0-1.0','license_evidence':m.get('usage'),'view':'unverified','view_label_authority':'none'})
        except Exception as e:errors.append({'record':record['id'],'media_id':media_id,'error':str(e)})
        if len(photos)==3:break
    return record,photos
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    # Download a bounded oversample in case files fail. Selection is deterministic, before inference.
    for record,photos in pool.map(images_for,ordered[:args.products+15]):
        if not photos or photos[0]['sha256'] in seen:continue
        if len(products)>=args.products:continue
        seen.add(photos[0]['sha256']);pid='P'+str(len(products)+1).zfill(3)
        c=record['content'];nr=c.get('descriptiveNonRepeating',{})
        source=nr.get('record_link') or c.get('record_link') or nr.get('guid') or c.get('guid') or ('https://www.si.edu/object/'+record.get('url','').split(':')[-1])
        (out/'metadata'/(pid+'.json')).write_text(json.dumps(record,indent=2)+'\n')
        products.append({'id':pid,'source_record_id':record['id'],'title':record['title'],'source_url':source,'unit':record['unitCode'],'photos':photos,'reference_attributes':labels(record),'split':'calibration' if len(products)<3 else 'evaluation','human_visual_labels':False,'prior_development_example':any(x in json.dumps(record) for x in ['2015.206.2.1','A2018.36.1.2','2019.43.2'])})
        print(json.dumps({'product':pid,'title':record['title'],'photos':len(photos),'catalogue_labels':len(products[-1]['reference_attributes'])}),flush=True)
doc={'schema':'threadflo.cap-classification-benchmark.v1','frozen_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'taxonomy':'headwear.cap@1.0.0','source':'Smithsonian CC0 public-photo pilot; no merchant photos','requested_products':args.products,'collection_receipts':collection,'errors':errors,'products':products,'label_rules':'Catalogue-supported specifications, extracted with saved deterministic rules. No independent human visual labels. Unknown values are excluded from accuracy denominators. Visibility is not established by a product specification. AI view/attribute labels, if added, are development labels only.','selection_rule':'Prefer up to three independent object media views, then SHA256 of source record ID. Byte duplicates excluded; near-duplicate audit is a separate pre-inference admission gate.'}
(out/'manifest.proposed.json').write_text(json.dumps(doc,indent=2)+'\n')
print(json.dumps({'products':len(products),'photos':sum(len(p['photos']) for p in products),'errors':len(errors),'manifest':'manifest.proposed.json'}),flush=True)
