"""Read-only inventory, including archive members. No OCR or network access."""
import argparse
import collections
import json
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from .core import ROOT,OUT,IMAGE_EXT,MAPPINGS,inspect_bytes,digest,write_json,write_rows

SOURCES={'ai4culture':ROOT/'datasets/external/AI4_C_datasets-main',
 'indofashion':ROOT/'datasets/external/indo-fashion-dataset','threadflo-real':ROOT/'datasets/real'}

def run(workers=8):
    all_rows=[];summary={};snapshot=[]
    for name,root in SOURCES.items():
        files=sorted(p for p in root.rglob('*') if p.is_file() and not p.is_symlink())
        stats={'files':len(files),'extensions':dict(collections.Counter(''.join(p.suffixes).lower() for p in files)),
          'folders':dict(collections.Counter(str(p.parent.relative_to(root)) for p in files)),
          'annotation_metadata_files':[str(p.relative_to(root)) for p in files if p.suffix.lower() in ('.json','.jsonl','.csv','.md') or p.name=='LICENSE'],
          'valid_images':0,'archive_images':0,'corrupt_images':[],'excluded_files':[],
          'visible_text':{'known':0,'unknown':0,'method':'not available; manual tagging required, no OCR'},
          'label_location':'annotation JSON; model receives pixels only'}
        tasks=[]
        for p in files:
            rel=str(p.relative_to(ROOT));st=p.stat()
            snapshot.append({'path':rel,'size':st.st_size,'mtime_ns':st.st_mtime_ns})
            if p.suffix.lower() in IMAGE_EXT:tasks.append(p)
            elif p.name.endswith('.tar.gz'):
                with tarfile.open(p,'r:gz') as archive:
                    for member in archive:
                        if not member.isfile():continue
                        if Path(member.name).suffix.lower() not in IMAGE_EXT:
                            stats['excluded_files'].append(rel+'::'+member.name);continue
                        try:
                            data=archive.extractfile(member).read();info=inspect_bytes(data)
                            # Extract only decoded image bytes to a neutral, content-addressed cache.
                            dest=OUT/'cache/sources'/f'{info["sha256"]}.jpg';dest.parent.mkdir(parents=True,exist_ok=True)
                            if not dest.exists():dest.write_bytes(data)
                            all_rows.append({'dataset':name,'path':rel+'::'+member.name,'local_path':str(dest.relative_to(ROOT)),'filename':Path(member.name).name,**info})
                            stats['archive_images']+=1
                        except Exception as e:stats['corrupt_images'].append({'path':rel+'::'+member.name,'error':type(e).__name__})
            else:stats['excluded_files'].append(rel)
        def scan(p):
            try:return {'dataset':name,'path':str(p.relative_to(ROOT)),'filename':p.name,**inspect_bytes(p.read_bytes())}
            except Exception as e:return {'path':str(p.relative_to(ROOT)),'error':type(e).__name__}
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for i,item in enumerate(pool.map(scan,tasks)):
                if 'error' in item:stats['corrupt_images'].append(item)
                else:all_rows.append(item)
                if i and i%10000==0:print(f'{name}: inspected {i}/{len(tasks)}',flush=True)
        rows=[r for r in all_rows if r['dataset']==name]
        stats['valid_images']=len(rows);stats['unique_exact_images']=len({r['sha256'] for r in rows})
        stats['visible_text']['unknown']=len(rows)
        counts=collections.Counter(r['filename'] for r in rows)
        stats['duplicate_filenames']={k:v for k,v in counts.items() if v>1}
        tokens=set(MAPPINGS['pattern'])|set(MAPPINGS['category'])|set(MAPPINGS['pattern'].values())|set(MAPPINGS['category'].values())-{'unsupported'}
        stats['filename_label_token_hits']={token:sum(token in r['filename'].lower() for r in rows) for token in sorted(tokens)}
        stats['directory_label_token_hits']={token:sum(token in str(Path(r['path']).parent).lower() for r in rows) for token in sorted(tokens)}
        stats['dimensions']={'min_width':min((r['width'] for r in rows),default=None),'max_width':max((r['width'] for r in rows),default=None),'min_height':min((r['height'] for r in rows),default=None),'max_height':max((r['height'] for r in rows),default=None),'frequencies':dict(collections.Counter(f'{r["width"]}x{r["height"]}' for r in rows))}
        if name=='ai4culture':
            stats['metadata']={}
            for p in root.rglob('*.json'):
                d=json.loads(p.read_text());stats['metadata'][p.name]={'images':len(d.get('images',[])),'annotations':len(d.get('annotations',[])),'categories':d.get('categories'),'licenses':d.get('licenses')}
            stats['rights_note']='Repository CC0 does not override per-image licenses.'
        elif name=='indofashion':
            stats['labels']={}
            for p in root.glob('*.json'):
                labels=collections.Counter(json.loads(line)['class_label'] for line in p.open() if line.strip());stats['labels'][p.name]=dict(labels)
            stats['rights_note']='research_only; production_training_allowed=false'
        summary[name]=stats
        print(name,stats['valid_images'],'valid images;',len(stats['corrupt_images']),'corrupt',flush=True)
    write_rows(OUT/'cache/inventory.jsonl',all_rows)
    write_json(OUT/'cache/source-snapshot.json',snapshot)
    write_json(OUT/'results/inventory-v0/summary.json',summary)
    return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=8);run(p.parse_args().workers)
