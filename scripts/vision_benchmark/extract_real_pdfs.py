"""Bounded offline PDF raster recovery. No text, OCR, links, or PDF scripts.

Poppler is executed with argument arrays, resource limits and deadlines. Optional
installed pdfplumber supplies image placement only. All assets start unapproved.
"""
import argparse
import collections
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import resource
import shutil
import subprocess
import tempfile
import time
import sys
import psutil
import cv2
import numpy as np
from PIL import Image, ImageOps
from .core import ROOT,OUT,VERSION,digest,inspect_bytes,write_json,write_rows,run_folder,safe_output
from .prepare import cluster

LIMITS={'pdf_bytes':512*1024**2,'pages':200,'objects':5000,'objects_per_page':64,
 'image_pixels':16_000_000,'image_side':12000,'render_side':3200,'render_dpi':220,
 'min_width':160,'min_height':160,'min_area':40000,'max_aspect':6,
 'parser_memory_bytes':3*1024**3,'parser_cpu_seconds':120,'parser_file_bytes':512*1024**2,
 'total_image_pixels':900_000_000,'render_regions_per_page':24}

def sha_file(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()

def child_limits():
    # Darwin refuses RLIMIT_AS. Parent also monitors resident memory on all OSes.
    if sys.platform!='darwin':resource.setrlimit(resource.RLIMIT_AS,(LIMITS['parser_memory_bytes'],LIMITS['parser_memory_bytes']))
    resource.setrlimit(resource.RLIMIT_CPU,(120,120))
    resource.setrlimit(resource.RLIMIT_FSIZE,(LIMITS['parser_file_bytes'],LIMITS['parser_file_bytes']))
    resource.setrlimit(resource.RLIMIT_NOFILE,(128,128))

def command(args,timeout=150):
    with tempfile.TemporaryFile() as stdout,tempfile.TemporaryFile() as stderr:
        process=subprocess.Popen([str(a) for a in args],stdout=stdout,stderr=stderr,
          preexec_fn=child_limits,env={**os.environ,'LC_ALL':'C'})
        started=time.monotonic()
        try:
            while process.poll() is None:
                if time.monotonic()-started>timeout:raise TimeoutError('PDF parser deadline')
                try:
                    if psutil.Process(process.pid).memory_info().rss>LIMITS['parser_memory_bytes']:raise MemoryError('PDF parser RSS limit')
                except psutil.NoSuchProcess:pass
                if stdout.tell()>16*1024**2 or stderr.tell()>16*1024**2:raise ValueError('Parser output limit')
                time.sleep(.1)
            if process.returncode:raise RuntimeError(f'PDF parser exited {process.returncode}')
            stdout.seek(0);return stdout.read(16*1024**2)
        finally:
            if process.poll() is None:process.kill()
            process.wait()

def bounded_size(width,height):
    if width<=0 or height<=0 or max(width,height)>LIMITS['image_side'] or width*height>LIMITS['image_pixels']:
        raise ValueError('UNSAFE_IMAGE_DIMENSIONS')

def parse_list(data):
    rows=[]
    for line in data.decode('utf8',errors='replace').splitlines():
        c=line.split()
        if len(c)<14 or not c[0].isdigit():continue
        rows.append({'page':int(c[0]),'index':int(c[1]),'type':c[2],'width':int(c[3]),
          'height':int(c[4]),'color_mode':c[5],'compressed_format':c[8],
          'object_id':c[10]+':'+c[11],'x_ppi':c[12],'y_ppi':c[13]})
    return rows

def photo_filter(image):
    w,h=image.size
    if min(w,h)<160 or w*h<40000:return 'SMALL_ASSET'
    if max(w/h,h/w)>6:return 'EXTREME_ASPECT_RATIO'
    # Ignore blank scan margins only for the graphic filter, never crop the asset.
    # A narrow hanging garment on a wide white canvas is still a useful photo.
    rgb=np.asarray(image.convert('RGB'));content=np.any(rgb<240,axis=2)
    ys,xs=np.nonzero(content)
    view=image.crop((int(xs.min()),int(ys.min()),int(xs.max())+1,int(ys.max())+1)) if len(xs) else image
    small=view.convert('L').resize((128,128));entropy=small.entropy()
    if entropy<3.2 or np.std(np.asarray(small))<12:return 'LOW_ENTROPY_GRAPHIC'
    return None

def photo_regions(image):
    """Conservative continuous-tone block detector; never uses OCR/text boxes.

    Whole-page components are withheld, not sent to a vision model. Uncertain
    crops are only proposals; reviewer must check boundaries and eligibility.
    """
    original=image
    if max(image.size)>1024:
        image=image.copy();image.thumbnail((1024,1024),Image.Resampling.LANCZOS)
    rgb=np.asarray(image.convert('RGB'));h,w=rgb.shape[:2];step=16
    active=np.zeros((math.ceil(h/step),math.ceil(w/step)),np.uint8)
    gray=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY)
    for y in range(active.shape[0]):
        for x in range(active.shape[1]):
            block=gray[y*step:(y+1)*step,x*step:(x+1)*step]
            hist=np.bincount((block//8).ravel(),minlength=32);prob=hist[hist>0]/block.size
            entropy=-np.sum(prob*np.log2(prob))
            active[y,x]=255 if entropy>3.0 and np.std(block)>16 else 0
    joined=cv2.morphologyEx(active,cv2.MORPH_CLOSE,np.ones((3,3),np.uint8))
    n,_,stats,_=cv2.connectedComponentsWithStats(joined)
    boxes=[]
    for x,y,bw,bh,area in stats[1:]:
        if area<30 or area/(bw*bh)<.38:continue
        left=max(0,int(x*step)-8);top=max(0,int(y*step)-8)
        right=min(w,int((x+bw)*step)+8);bottom=min(h,int((y+bh)*step)+8)
        # Never treat a complete page raster as a recovered photograph.
        if (right-left)*(bottom-top)>.85*w*h:continue
        crop=image.crop((left,top,right,bottom))
        if photo_filter(crop) is None:
            sx=original.width/w;sy=original.height/h
            l,t,r,b=round(left*sx),round(top*sy),round(right*sx),round(bottom*sy)
            boxes.append([l,t,r-l,b-t])
    return boxes[:LIMITS['render_regions_per_page']]

def placements(pdf):
    bundled=Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3'
    # Optional runtime, never install or download. Missing geometry is explicit.
    python=os.environ.get('THREADFLO_PDF_GEOMETRY_PYTHON',str(bundled))
    if not Path(python).is_file():return {},'UNAVAILABLE'
    try:
        data=json.loads(command([python,Path(__file__).with_name('pdf_placements.py'),pdf]))
        return {p['page']:p for p in data},'AVAILABLE'
    except Exception:return {},'UNAVAILABLE'

def candidate(image,raw,meta,cache):
    image=ImageOps.exif_transpose(image).convert('RGB');bounded_size(*image.size)
    image=Image.fromarray(np.asarray(image).copy())
    pixel_sha=digest(image.tobytes()+str(image.size).encode())
    dest=safe_output(cache/f'{pixel_sha}.png')
    if not dest.exists():image.save(dest)
    raw_dest=safe_output(cache/(digest(raw)+('.jpg' if raw.startswith(b'\xff\xd8') else '.raster')))
    if not raw_dest.exists():raw_dest.write_bytes(raw)
    info=inspect_bytes(dest.read_bytes());reason=photo_filter(image)
    return {**meta,**info,'path':str(dest.relative_to(ROOT)),
      'source_image_id':digest([meta['source_file_sha256'],meta['source_page'],meta['pdf_image_index'],meta['extraction_method'],pixel_sha])[:24],
      'dataset':'threadflo-real','dataset_version':VERSION,'source_type':'pdf',
      'derived_image_sha256':info['sha256'],'original_raster_byte_sha256':digest(raw),
      'extracted_raster_path':str(raw_dest.relative_to(ROOT)),
      'label_task':'manual_review','original_label':None,'normalized_label':None,
      'rights_status':'unknown','production_training_allowed':False,'has_visible_text':None,
      'eligible_for_visual_benchmark':False,'eligibility':'EXCLUDED' if reason else 'MANUAL_REVIEW_REQUIRED',
      'automatic_rejection':reason,'notes':None}

def extract_pdf(pdf,geometry=True):
    pdf=Path(pdf).resolve();started=time.perf_counter();before=sha_file(pdf)
    summary={'source_file':pdf.name,'source_path':str(pdf.relative_to(ROOT)) if pdf.is_relative_to(ROOT) else pdf.name,
      'source_file_sha256':before,'pages':0,'embedded_raster_occurrences':0,'unique_embedded_objects':0,
      'render_fallback_pages':[],'failures':[],'limits':LIMITS}
    rows=[];cache=safe_output(OUT/'cache/pdf-assets'/before);cache.mkdir(parents=True,exist_ok=True)
    try:
        if pdf.stat().st_size>LIMITS['pdf_bytes']:raise ValueError('PDF_BYTE_LIMIT')
        info=command(['pdfinfo',pdf]).decode('utf8',errors='replace')
        match=re.search(r'^Pages:\s+(\d+)',info,re.M)
        if not match:raise ValueError('NO_PAGE_COUNT')
        count=int(match[1]);summary['pages']=count
        if count>LIMITS['pages']:raise ValueError('PAGE_LIMIT')
        if re.search(r'^Encrypted:\s+yes',info,re.M):raise ValueError('ENCRYPTED_PDF')
        objects=parse_list(command(['pdfimages','-list',pdf]))
        if len(objects)>LIMITS['objects']:raise ValueError('OBJECT_LIMIT')
        summary['embedded_raster_occurrences']=sum(o['type']=='image' for o in objects)
        summary['unique_embedded_objects']=len({o['object_id'] for o in objects if o['type']=='image'})
        if sum(o['width']*o['height'] for o in objects)>LIMITS['total_image_pixels']:raise ValueError('TOTAL_PIXEL_LIMIT')
        pages,status=placements(pdf) if geometry else ({},'UNAVAILABLE');summary['placement_status']=status
        page_size=re.search(r'^Page size:\s+([\d.]+) x ([\d.]+)',info,re.M)
        default_page_size=[float(page_size[1]),float(page_size[2])] if page_size else None
        write_json(cache/'objects.json',objects)
        for page in range(1,count+1):
            on_page=[o for o in objects if o['page']==page];recovered=0;page_info=pages.get(page,{})
            try:
                if len(on_page)>LIMITS['objects_per_page']:raise ValueError('PAGE_OBJECT_LIMIT')
                for o in on_page:bounded_size(o['width'],o['height'])
                with tempfile.TemporaryDirectory(dir=cache) as temporary:
                    temp=Path(temporary)
                    if on_page:command(['pdfimages','-f',page,'-l',page,'-png','-j',pdf,temp/'raster'])
                    for o in on_page:
                        if o['type']!='image':continue
                        # pdfimages numbering starts at zero for each -f subset.
                        found=list(temp.glob(f'raster-{on_page.index(o):03d}.*'))
                        if len(found)!=1:summary['failures'].append({'page':page,'object':o['object_id'],'error':'RASTER_NOT_RECOVERED'});continue
                        raw=found[0].read_bytes()
                        with Image.open(io.BytesIO(raw)) as source:
                            bounded_size(*source.size);source.load();image=source.copy()
                        placement=[v['bbox'] for v in pages.get(page,{}).get('images',[]) if v['object_id']==o['object_id'].split(':')[0]]
                        page_info=pages.get(page,{})
                        full_page=any(b[2]*b[3]>.85*page_info['width']*page_info['height'] for b in placement)
                        meta={'source_file':pdf.name,'source_file_sha256':before,'source_page':page,
                          'source_group_id':f'{before}:page{page}','pdf_image_index':o['index'],
                          'pdf_object_id':o['object_id'],'original_width':o['width'],'original_height':o['height'],
                          'color_mode':o['color_mode'],'compressed_format':o['compressed_format'],
                          'bbox_on_page':placement[0] if placement else None,'placements_on_page':placement,
                          'extraction_method':'embedded_raster'}
                        # Without geometry, page-like aspect is conservative: manual region fallback.
                        if not pages:
                            if default_page_size:
                                try:
                                    placed_area=(o['width']*72/float(o['x_ppi']))*(o['height']*72/float(o['y_ppi']))
                                    full_page=placed_area>.85*default_page_size[0]*default_page_size[1]
                                except (ValueError,ZeroDivisionError):full_page=True
                            else:full_page=True  # geometry unknown: do not trust whole raster
                        if full_page:continue
                        row=candidate(image,raw,meta,cache);rows.append(row)
                        if not row['automatic_rejection']:recovered+=1
                    if recovered==0:
                        summary['render_fallback_pages'].append(page)
                        command(['pdftoppm','-f',page,'-l',page,'-singlefile','-r',LIMITS['render_dpi'],
                          '-scale-to',LIMITS['render_side'],'-png',pdf,temp/'page'])
                        with Image.open(temp/'page.png') as render:
                            bounded_size(*render.size);image=render.convert('RGB')
                        boxes=photo_regions(image)
                        for i,(x,y,w,h) in enumerate(boxes):
                            crop=image.crop((x,y,x+w,y+h));buf=io.BytesIO();crop.save(buf,format='PNG')
                            meta={'source_file':pdf.name,'source_file_sha256':before,'source_page':page,
                              'source_group_id':f'{before}:page{page}','pdf_image_index':i,'pdf_object_id':None,
                              'extraction_method':'rendered_page_crop','render_dpi':LIMITS['render_dpi'],
                              'render_dimensions':list(image.size),'render_max_side':LIMITS['render_side'],
                              'effective_render_dpi':image.width*72/page_info['width'] if page_info.get('width') else None,
                              'crop_bbox':[x,y,w,h],'bbox_on_page':None,'color_mode':'RGB','compressed_format':'PNG'}
                            rows.append(candidate(crop,buf.getvalue(),meta,cache))
            except Exception as e:summary['failures'].append({'page':page,'error':type(e).__name__+': '+str(e)[:120]})
            if page%10==0:print(f'PDF pages {page}/{count}; assets {len(rows)}',flush=True)
    except Exception as e:summary['failures'].append({'error':type(e).__name__+': '+str(e)[:120]})
    finally:
        summary['source_sha256_after']=sha_file(pdf);summary['source_unchanged']=before==summary['source_sha256_after']
        if not summary['source_unchanged']:raise RuntimeError('SOURCE_INTEGRITY_FAILURE')
    summary['runtime_seconds']=time.perf_counter()-started
    return rows,summary

def run(run_id='v0-real-pdf',refilter=False):
    if run_id=='v0-first':raise ValueError('Historical v0-first is immutable for PDF extension')
    folder=run_folder(run_id);rows=[];sources=[]
    if refilter:
        from .core import read_rows,image_path
        previous=json.loads((folder/'pdf-extraction.json').read_text());sources=previous['sources'];rows=read_rows(folder/'pdf-candidates.jsonl')
        for source in sources:
            if sha_file(ROOT/source['source_path'])!=source['source_file_sha256']:raise ValueError('PDF changed: re-extract before refilter')
        for r in rows:
            with Image.open(image_path(r)) as im:reason=photo_filter(im)
            r['automatic_rejection']=reason;r['eligibility']='EXCLUDED' if reason else 'MANUAL_REVIEW_REQUIRED'
            r['eligible_for_visual_benchmark']=False
    else:
        for pdf in sorted((ROOT/'datasets/real').rglob('*')):
            if pdf.is_file() and not pdf.is_symlink() and pdf.suffix.lower() =='.pdf':
                r,s=extract_pdf(pdf);rows+=r;sources.append(s)
    cluster(rows)
    groups=collections.defaultdict(list)
    for r in rows:groups[r['split_group_id']].append(r)
    for group in groups.values():
        representative=min(group,key=lambda r:(bool(r['automatic_rejection']),-r['width']*r['height'],r['source_image_id']))['source_image_id']
        for r in group:r['duplicate_of']=None if r['source_image_id']==representative else representative
    write_rows(folder/'pdf-candidates.jsonl',rows)
    for s in sources:
        own=[r for r in rows if r['source_file_sha256']==s['source_file_sha256']]
        s.update({'assets_recovered':len(own),'candidate_photos':sum(not r['automatic_rejection'] for r in own),
          'automatically_rejected':sum(bool(r['automatic_rejection']) for r in own),
          'duplicate_copies':sum(bool(r['duplicate_of']) for r in own),
          'duplicate_groups':len({r['split_group_id'] for r in own if r['duplicate_group_size']>1}),
          'extraction_methods':dict(collections.Counter(r['extraction_method'] for r in own))})
    result={'run_id':run_id,'sources':sources,'assets':len(rows),'no_ocr':True,'no_pdf_text':True,
      'human_surface_masks':0,'historical_baseline':'v0-first'}
    write_json(folder/'pdf-extraction.json',result)
    print(json.dumps(result,indent=2));return result

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v0-real-pdf');p.add_argument('--refilter',action='store_true');a=p.parse_args();run(a.run_id,a.refilter)
