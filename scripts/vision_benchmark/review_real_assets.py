"""Loopback-only eligibility / polygon review. No production services or uploads."""
import argparse
import collections
import json
import secrets
import threading
from datetime import datetime,timezone
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from .core import ROOT,OUT,read_rows,write_rows,write_json,run_folder,image_path,empty_review,validate_review

PHOTO_TYPES=['full_garment','partial_garment','folded_textile','multi_surface','close_up','ambiguous_category']
PHOTO_TYPES+=['person_present','cluttered_background','plain_textile','highly_decorated']
DECORATION_TYPES=['field','edge_band','curved_band','focal_motif','repeated_motif_field','dense_decorative_region','plain_region','transition_region','unknown']
DECORATION_TYPES+=['plain_field','focal_region','mixed_region','unknown_region']
DECISIONS=['VISUAL_BENCHMARK_ELIGIBLE','TEXT_SENSITIVITY_ONLY','EXCLUDE','MANUAL_REVIEW_REQUIRED']

def rows_if(path):return read_rows(path) if path.exists() else []

def validate_asset_review(review,row,design_mode=False):
    if review.get('source_image_id')!=row['source_image_id']:raise ValueError('Unknown image')
    if review.get('product_photo') not in ['PRODUCT_PHOTO','NOT_PRODUCT_PHOTO','UNCERTAIN']:raise ValueError('Product-photo review required')
    if review.get('eligibility') not in DECISIONS:raise ValueError('Invalid eligibility')
    if not isinstance(review.get('reviewer'),str) or not review['reviewer'].strip():raise ValueError('Reviewer required')
    if len(review['reviewer'])>160:raise ValueError('Reviewer too long')
    if review.get('reviewer_kind') not in ('human','assistant'):raise ValueError('Reviewer provenance required')
    if review['eligibility'] in DECISIONS[:2] and review['product_photo']!='PRODUCT_PHOTO':raise ValueError('Only product photographs can be approved')
    if row.get('extraction_method')=='rendered_page_crop' and review['eligibility'] in DECISIONS[:2] and review.get('photo_bounds_confirmed') is not True:
        raise ValueError('Confirm rendered crop preserves the complete photograph, including all textile surfaces')
    if row.get('automatic_rejection') and review['eligibility'] in DECISIONS[:2]:raise ValueError('Automatically rejected asset cannot be approved without re-extraction')
    if any(t not in PHOTO_TYPES for t in review.get('photo_types',[])):raise ValueError('Invalid photo type')
    if design_mode:
        from .design_schema import DESIGN_FAILURES
        from .core import FAILURES
        if any(t not in DESIGN_FAILURES for t in review.get('failure_tags',[])):raise ValueError('Invalid design failure tag')
        validate_review({**review,'failure_tags':[t for t in review.get('failure_tags',[]) if t in FAILURES]})
    else:validate_review(review)
    surfaces=review.get('surfaces',[])
    if len(surfaces)>50:raise ValueError('Too many surfaces')
    if surfaces and review['eligibility']!='VISUAL_BENCHMARK_ELIGIBLE':raise ValueError('Approve image before surface annotation')
    ids=set()
    for s in surfaces:
        region_kind=s.get('region_kind','textile')
        if region_kind not in ('textile','ignore','decoration'):raise ValueError('Invalid region kind')
        if region_kind=='ignore' and s.get('region_label') not in ('person','background','text_overlay','uncertain'):raise ValueError('Invalid ignore reason')
        if region_kind=='decoration' and s.get('region_label') not in DECORATION_TYPES:raise ValueError('Invalid neutral decoration label')
        if len(str(s.get('notes','')))>1000:raise ValueError('Region notes too long')
        if not isinstance(s.get('surface_id'),str) or s['surface_id'] in ids:raise ValueError('Unique surface IDs required')
        ids.add(s['surface_id']);poly=s.get('segmentation')
        if not isinstance(poly,list) or not 3<=len(poly)<=500:raise ValueError('Polygon needs 3–500 vertices')
        for point in poly:
            if not isinstance(point,list) or len(point)!=2 or any(not isinstance(v,(float,int)) or isinstance(v,bool) or not 0<=v<=1 for v in point):raise ValueError('Normalized polygon coordinates required')
        if s.get('visibility','partial') not in ('full','partial'):raise ValueError('Invalid visibility')
        if len(str(s.get('ground_color_label','')))>80 or len(str(s.get('surface_group_id','')))>80:raise ValueError('Surface label too long')
    if not isinstance(review.get('annotation_complete',False),bool):raise ValueError('Completion must be boolean')
    if review.get('annotation_complete'):
        if review['reviewer_kind']!='human' or not any(s.get('region_kind','textile')=='textile' for s in surfaces):raise ValueError('Human textile masks required for adjudication')
        if review['eligibility']!='VISUAL_BENCHMARK_ELIGIBLE':raise ValueError('Adjudication requires eligible photo')
    return review

def refresh(run_id):
    if run_id=='v0-first':raise ValueError('Historical baseline is immutable')
    folder=run_folder(run_id);assets=rows_if(folder/'pdf-candidates.jsonl')
    reviews={r['source_image_id']:r for r in rows_if(folder/'asset-reviews.jsonl')}
    quality={r['source_image_id']:r for r in rows_if(folder/'manual-reviews.jsonl')};annotations=[]
    for row in assets:
        r=reviews.get(row['source_image_id'])
        row['eligible_for_visual_benchmark']=False
        if r:
            validate_asset_review(r,row,(folder/'design-protocol.json').exists() or (folder/'ground-truth-protocol.json').exists())
            row['eligibility']='EXCLUDED' if r['eligibility']=='EXCLUDE' else r['eligibility']
            row['has_visible_text']=r.get('has_visible_text');row['eligibility_reviewer']=r['reviewer'];row['eligibility_reviewer_kind']=r['reviewer_kind']
            row['eligible_for_visual_benchmark']=r['eligibility']=='VISUAL_BENCHMARK_ELIGIBLE' and not row.get('duplicate_of')
            q=quality.setdefault(row['source_image_id'],empty_review(row))
            for key in ('has_visible_text','text_boxes'):q[key]=r.get(key,[] if key=='text_boxes' else None)
            q['eligibility_reviewer']=r['reviewer']
            from .core import REVIEW
            if any(k in r for k in REVIEW):
                for key in [*REVIEW,'unsupported_claim','text_leakage_suspected','failure_tags','notes']:
                    if key in r:q[key]=r[key]
                q['reviewer']=r['reviewer'];q['reviewer_kind']=r['reviewer_kind']
            elif r.get('text_boxes'):
                q['reviewer']=r['reviewer'];q['reviewer_kind']=r['reviewer_kind']
            if r.get('surfaces'):
                annotations.append({'image_id':row['source_image_id'],'image_sha256':row['sha256'],
                  'width':row['width'],'height':row['height'],'coordinate_system':'normalized_xy',
                  'rights_status':'unknown','production_training_allowed':False,
                  'annotation_complete':r.get('annotation_complete',False),
                  'review_timestamp':r.get('review_timestamp'),'review_version':r.get('review_version'),
                  **{key:[{**s,'relationship':s.get('relationship') or 'unknown','reviewer':r['reviewer'],
                    'review_timestamp':r.get('review_timestamp'),'review_version':r.get('review_version'),
                    'review_status':'human_verified' if r['reviewer_kind']=='human' else 'assistant_draft'}
                    for s in r['surfaces'] if s.get('region_kind','textile')==kind]
                     for key,kind in [('surfaces','textile'),('ignore_regions','ignore'),('decorative_regions','decoration')]}})
    write_rows(folder/'real-manifest.jsonl',assets)
    write_rows(folder/'manual-reviews.jsonl',list(quality.values()))
    write_rows(folder/'surface-annotations.jsonl',annotations)
    return assets,reviews

def save_review(run_id,review):
    if run_id=='v0-first':raise ValueError('Historical baseline is immutable')
    folder=run_folder(run_id);assets=rows_if(folder/'pdf-candidates.jsonl')
    row=next((r for r in assets if r['source_image_id']==review.get('source_image_id')),None)
    if row is None:raise ValueError('Unknown image')
    validate_asset_review(review,row,(folder/'design-protocol.json').exists() or (folder/'ground-truth-protocol.json').exists())
    if (folder/'design-protocol.json').exists():
        from .design_schema import validate_design
        prediction=folder/'gallery'/row['source_image_id']/'design.json'
        validate_design(review,row,json.loads(prediction.read_text()) if prediction.exists() else None,rows_if(folder/'motif-pairs.jsonl'))
    reviews={r['source_image_id']:r for r in rows_if(folder/'asset-reviews.jsonl')}
    if (folder/'ground-truth-protocol.json').exists():
        from .ground_truth import validate_new,record_confirmations
        prediction=run_folder('v3-visual-design')/'gallery'/row['source_image_id']/'design.json'
        previous=reviews.get(row['source_image_id'],{})
        validate_new(review,row,previous,rows_if(folder/'motif-pairs.jsonl'),json.loads(prediction.read_text()) if prediction.exists() else {})
        review=record_confirmations(run_id,review,previous)
    review={**review,'review_timestamp':datetime.now(timezone.utc).isoformat(),
            'review_version':reviews.get(row['source_image_id'],{}).get('review_version',0)+1}
    history=rows_if(folder/'asset-review-history.jsonl');history.append(review)
    write_rows(folder/'asset-review-history.jsonl',history)
    reviews[row['source_image_id']]=review;write_rows(folder/'asset-reviews.jsonl',list(reviews.values()))
    refresh(run_id)
    return review

def serve(run_id,port=3038):
    if run_id=='v0-first':raise ValueError('Use a new PDF run ID')
    folder=run_folder(run_id);fingerprint_phase=(folder/'fingerprint-protocol.json').exists()
    if not fingerprint_phase:refresh(run_id)
    token=secrets.token_urlsafe(32);lock=threading.Lock()
    class Handler(BaseHTTPRequestHandler):
        def reply(self,data,status=200,mime='application/json'):
            content=data if isinstance(data,bytes) else json.dumps(data).encode()
            self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(content)))
            self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")
            self.end_headers();self.wfile.write(content)
        def valid_host(self):return self.headers.get('Host')==f'127.0.0.1:{self.server.server_port}'
        def do_GET(self):
            if not self.valid_host():return self.reply({'error':'Invalid host'},403)
            path=urlparse(self.path).path
            if path=='/':return self.reply((folder/'report.html').read_bytes() if fingerprint_phase else Path(__file__).with_name('real_review.html').read_bytes(),mime='text/html; charset=utf-8')
            if fingerprint_phase and path.startswith('/assets/'):
                p=(folder/path.lstrip('/')).resolve()
                if p.is_relative_to((folder/'assets').resolve()) and p.suffix=='.png' and p.is_file():return self.reply(p.read_bytes(),mime='image/png')
                return self.reply({'error':'Not found'},404)
            if path=='/api/assets':
                if fingerprint_phase:return self.reply({'run_id':run_id,'token':token,'fingerprint_phase':True})
                with lock:assets,reviews=refresh(run_id)
                extra={}
                if (folder/'ground-truth-protocol.json').exists():
                    from .ground_truth import VOCAB
                    extra={'design_vocab':VOCAB,'ground_truth_phase':True,'motif_pairs':rows_if(folder/'motif-pairs.jsonl')}
                elif (folder/'design-protocol.json').exists():
                    from .design_schema import VOCAB
                    extra={'design_vocab':VOCAB,'motif_pairs':rows_if(folder/'motif-pairs.jsonl')}
                return self.reply({'run_id':run_id,'token':token,'assets':assets,'reviews':reviews,'photo_types':PHOTO_TYPES,**extra})
            if path=='/design-review.js' and ((folder/'design-protocol.json').exists() or (folder/'ground-truth-protocol.json').exists()):
                script='ground_truth_review.js' if (folder/'ground-truth-protocol.json').exists() else 'design_review.js'
                return self.reply(Path(__file__).with_name(script).read_bytes(),mime='text/javascript; charset=utf-8')
            if path.startswith('/design/') and ((folder/'design-protocol.json').exists() or (folder/'ground-truth-protocol.json').exists()):
                id=path.split('/')[-1]
                if any(r['source_image_id']==id for r in rows_if(folder/'pdf-candidates.jsonl')):
                    source=run_folder('v3-visual-design') if (folder/'ground-truth-protocol.json').exists() else folder
                    p=source/'gallery'/id/'design.json'
                    return self.reply(json.loads(p.read_text()) if p.exists() else {'surfaces':[]})
            if path.startswith('/asset/'):
                id=path.split('/')[-1];row=next((r for r in rows_if(folder/'pdf-candidates.jsonl') if r['source_image_id']==id),None)
                if row:return self.reply(image_path(row).read_bytes(),mime='image/png')
            return self.reply({'error':'Not found'},404)
        def do_POST(self):
            if not self.valid_host() or self.headers.get('X-Review-Token')!=token or self.headers.get('Origin') not in (None,f'http://127.0.0.1:{self.server.server_port}'):
                return self.reply({'error':'Local review token required'},403)
            if self.path!=('/api/fingerprint-review' if fingerprint_phase else '/api/review'):return self.reply({'error':'Not found'},404)
            try:
                length=int(self.headers.get('Content-Length','0'))
                if not 0<length<256000:raise ValueError('Review size limit')
                data=json.loads(self.rfile.read(length))
                with lock:
                    if fingerprint_phase:
                        from .fingerprint_report import save_review as save_fingerprint_review
                        saved=save_fingerprint_review(folder,data)
                    else:saved=save_review(run_id,data)
                self.reply({'saved':True,'review':saved})
            except (ValueError,TypeError,KeyError) as e:self.reply({'error':str(e)},400)
    server=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    print(f'Local review: http://127.0.0.1:{server.server_port}/ · {run_id}',flush=True);server.serve_forever()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v0-real-pdf');p.add_argument('--port',type=int,default=3038);p.add_argument('--import-reviews',type=Path);p.add_argument('--refresh',action='store_true');a=p.parse_args()
    if a.import_reviews:
        for review in read_rows(a.import_reviews):save_review(a.run_id,review)
    elif a.refresh:refresh(a.run_id)
    else:serve(a.run_id,a.port)
