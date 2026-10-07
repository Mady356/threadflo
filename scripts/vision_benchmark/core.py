from __future__ import annotations
import hashlib
import io
import json
import os
import re
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
from scipy.fft import dctn

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'benchmarks'
VERSION = 'benchmark-v0'
PIPELINE = 'surface-v1'
MODEL = 'threadflo.dinov2-vits14-384@1.0.0'
SEED = 20261007
MAPPINGS = json.loads(Path(__file__).with_name('mappings.json').read_text())
IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff'}
FAILURES = ['SURFACE_MISSED','SURFACE_OVERSEGMENTED','SURFACE_MERGED','BACKGROUND_INCLUDED',
 'PERSON_INCLUDED','COLOR_WRONG','PATTERN_WRONG','PATTERN_UNMAPPABLE','DECORATIVE_REGION_MISSED',
 'DECORATIVE_REGION_NOISY','CATEGORY_WRONG','CATEGORY_UNSUPPORTED','TEXT_LEAKAGE','TEXT_SENSITIVITY',
 'MODEL_GUESSED_MATERIAL','MODEL_GUESSED_TECHNIQUE','MODEL_GUESSED_COMMERCIAL_FACT',
 'QWEN_TIMEOUT','DINO_FAILURE','SAM_FAILURE','PIPELINE_FAILURE','OTHER']
REVIEW = {'surface_discovery':['correct','partial','wrong'],
 'foreground_isolation':['correct','background_included','person_included','wrong'],
 'surface_grouping':['correct','oversegmented','merged','wrong'], 'color':['correct','partial','wrong'],
 'pattern':['correct','partial','wrong','not_assessable'], 'decorative_regions':['useful','partial','useless'],
 'category':['correct','wrong','unknown','not_assessable']}

def digest(value):
    return hashlib.sha256(value if isinstance(value, bytes) else json.dumps(value, sort_keys=True).encode()).hexdigest()

def safe_output(path):
    p=Path(path).resolve()
    if not (p.is_relative_to(OUT.resolve()) or p.is_relative_to((ROOT/'datasets/manifests').resolve())):raise ValueError('Refusing to write source datasets or production files')
    return p

def write_json(path, value):
    path=safe_output(path); path.parent.mkdir(parents=True,exist_ok=True)
    temporary=path.with_suffix(path.suffix+'.tmp')
    temporary.write_text(json.dumps(value, indent=2, allow_nan=False)); temporary.replace(path)

def write_rows(path, rows):
    path=safe_output(path);path.parent.mkdir(parents=True,exist_ok=True)
    temporary=path.with_suffix(path.suffix+'.tmp')
    with temporary.open('w') as f:
        for row in rows:f.write(json.dumps(row,allow_nan=False)+'\n')
    temporary.replace(path)

def read_rows(path):
    with Path(path).open() as f:return [json.loads(line) for line in f if line.strip()]

def manifest(dataset,run_id=None):
    path=ROOT/'datasets/manifests'/f'{dataset}-v0.jsonl'
    if dataset=='threadflo-real' and run_id and (run_folder(run_id)/'real-manifest.jsonl').exists():path=run_folder(run_id)/'real-manifest.jsonl'
    rows=read_rows(path)
    for r in rows:
        required={'dataset','dataset_version','source_image_id','path','label_task','original_label',
          'normalized_label','split_group_id','rights_status','production_training_allowed',
          'has_visible_text','eligible_for_visual_benchmark','sha256','phash','split'}
        if not required<=r.keys():raise ValueError('Invalid manifest row')
        if r['split'] not in ('train','validation','holdout'):raise ValueError('Invalid split')
        if r['production_training_allowed']:raise ValueError('Benchmark registry must not authorize production')
        if not re.fullmatch('[a-f0-9]{24}',r['source_image_id']) or not re.fullmatch('[a-f0-9]{64}',r['sha256']) or not re.fullmatch('[a-f0-9]{16}',r['phash']):raise ValueError('Invalid image identity/hash')
    return rows

def image_path(row):
    # The inference boundary receives bytes/PIL pixels, never this metadata record.
    p=(ROOT/row.get('local_path',row['path'])).resolve()
    if not (p.is_relative_to((ROOT/'datasets').resolve()) or p.is_relative_to((OUT/'cache').resolve())):raise ValueError('Unsafe image path')
    return p

def model_pixels(row):
    with Image.open(image_path(row)) as image:
        pixels=ImageOps.exif_transpose(image).convert('RGB')
        return Image.fromarray(np.asarray(pixels).copy())  # drop EXIF/comments/info

def run_folder(run_id):
    if not re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,79}',run_id):raise ValueError('Invalid benchmark run id')
    return OUT/'results'/run_id

def phash(image):
    small=np.asarray(image.convert('L').resize((32,32),Image.Resampling.LANCZOS),dtype=float)
    coefficients=dctn(small,type=2,norm='ortho')[:8,:8].flatten()
    bits=coefficients>np.median(coefficients[1:]);bits[0]=False
    return f'{sum(int(b)<<i for i,b in enumerate(bits)):016x}'

def inspect_bytes(data):
    with Image.open(io.BytesIO(data)) as check:check.verify()
    image=ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB');image.load()
    return {'width':image.width,'height':image.height,'sha256':digest(data),'phash':phash(image),
      'pixel_sha256':digest(image.tobytes()+str(image.size).encode())}

def split_for(group):
    n=int(digest([SEED,group])[:12],16)/16**12
    return 'train' if n<.7 else 'validation' if n<.85 else 'holdout'

def eligible(rows):
    return [r for r in rows if r['eligible_for_visual_benchmark'] and r['normalized_label'] not in (None,'unsupported')]

def select(rows, per_class=0):
    # Predeclared, label-stratified group sample. No outcomes or holdout tuning.
    if not per_class:return rows
    chosen=[]
    for label in sorted({r['normalized_label'] for r in rows}):
        groups={r['split_group_id'] for r in rows if r['normalized_label']==label}
        kept=set(sorted(groups,key=lambda g:digest(['sample-v0',SEED,g]))[:per_class])
        chosen.extend(r for r in rows if r['normalized_label']==label and r['split_group_id'] in kept)
    return sorted(chosen,key=lambda r:r['source_image_id'])

def cache_path(row):
    key=digest([MODEL,PIPELINE,'imagenet-resize-224-bicubic@1.0.0',row['sha256']])
    return OUT/'cache/embeddings'/row['dataset']/row['source_image_id']/f'{key}.npz'

def production_export(rows):
    # This harness cannot grant production rights, even for permissively licensed sources.
    return []

def empty_review(row):
    return {'source_image_id':row['source_image_id'],**{k:None for k in REVIEW},
      'unsupported_claim':None,'text_leakage_suspected':None,'has_visible_text':None,
      'text_boxes':[],'failure_tags':[],'reviewer':None,'notes':None}

def validate_review(r):
    for k,values in REVIEW.items():
        if r.get(k) is not None and r[k] not in values:raise ValueError(k)
    for k in ['unsupported_claim','text_leakage_suspected','has_visible_text']:
        if r.get(k) is not None and not isinstance(r[k],bool):raise ValueError(k)
    if any(t not in FAILURES for t in r.get('failure_tags',[])):raise ValueError('failure_tags')
    for b in r.get('text_boxes',[]):
        if len(b)!=4 or any(not 0<=v<=1 for v in b) or b[2]<=0 or b[3]<=0 or b[0]+b[2]>1 or b[1]+b[3]>1:raise ValueError('text_boxes')
    return r
