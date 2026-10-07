"""Join inspected pixels to labels, cluster duplicates BEFORE splitting."""
import collections
import json
from pathlib import Path
from .core import ROOT,OUT,MAPPINGS,VERSION,digest,read_rows,write_rows,write_json,split_for

class BKTree:
    def __init__(self):self.root=None
    def near(self,value,radius=4):
        todo=[self.root] if self.root else []
        while todo:
            key,index,children=todo.pop();d=(key^value).bit_count()
            if d<=radius:yield index
            todo.extend(v for edge,v in children.items() if d-radius<=edge<=d+radius)
    def add(self,value,index):
        if self.root is None:self.root=(value,index,{});return
        node=self.root
        while True:
            d=(value^node[0]).bit_count()
            if d==0:return
            if d not in node[2]:node[2][d]=(value,index,{});return
            node=node[2][d]

def cluster(rows):
    parent=list(range(len(rows)));tree=BKTree();identities={}
    def root(i):
        while parent[i]!=i:parent[i]=parent[parent[i]];i=parent[i]
        return i
    def union(a,b):
        a,b=root(a),root(b)
        if a!=b:parent[max(a,b)]=min(a,b)
    ordered=sorted(range(len(rows)),key=lambda i:rows[i]['source_image_id'])
    for n,i in enumerate(ordered):
        row=rows[i];value=int(row['phash'],16)
        for j in tree.near(value):union(i,j)
        tree.add(value,i)
        for field in ('sha256','pixel_sha256','identity_group'):
            v=row.get(field)
            if not v:continue
            key=(field,v)
            if key in identities:union(i,identities[key])
            else:identities[key]=i
        if n and n%20000==0:print('grouped',n,flush=True)
    members=collections.defaultdict(list)
    for i,row in enumerate(rows):members[root(i)].append(row)
    for group in members.values():
        gid='dup:'+min(r['sha256'] for r in group)
        for r in group:r['split_group_id']=gid;r['split']=split_for(gid);r['duplicate_group_size']=len(group)
        for task in {r['label_task'] for r in group}:
            subset=[r for r in group if r['label_task']==task]
            labels={r['normalized_label'] for r in subset if r['normalized_label'] not in (None,'unsupported')}
            if len(labels)>1:
                for r in subset:r['eligible_for_visual_benchmark']=False;r['notes']='Conflicting labels in duplicate cluster; quarantined.'
    return rows

def run():
    inventory=read_rows(OUT/'cache/inventory.jsonl');rows=[]
    def base(r,task,label,normal,rights='unknown',identity=None):
        return {**r,'dataset_version':VERSION,'source_image_id':digest([r['dataset'],r['path']])[:24],
          'label_task':task,'original_label':label,'normalized_label':normal,
          'rights_status':rights,'production_training_allowed':False,'has_visible_text':None,
          'eligible_for_visual_benchmark':normal not in (None,'unsupported'),
          'identity_group':digest(identity) if identity else None,'notes':None}
    for task,filename,folder in [('pattern','AI4C_Textile_Pattern_Dataset_2024-06-01_0.json','textile_pattern_dataset'),('color','AI4C_Fashion_Color_Dataset_2024-06-01_0.json','color_detection_dataset')]:
        d=json.loads((ROOT/'datasets/external/AI4_C_datasets-main/color_detection_dataset'/filename).read_text())
        cats={c['id']:c.get('label',c['name']) for c in d['categories']};licenses={c['id']:c['name'] for c in d['licenses']}
        annotations=collections.defaultdict(list)
        for a in d['annotations']:annotations[a['image_id']].append(cats[a['category_id']])
        files=collections.defaultdict(list)
        for r in inventory:
            if r['dataset']=='ai4culture' and f'/{folder}/' in r['path']:files[r['filename']].append(r)
        for image in d['images']:
            for r in files[image['file_name']]:
                labels=annotations[image['id']];label=labels[0] if len(labels)==1 else labels
                normal=MAPPINGS['pattern'].get(label,'unsupported') if task=='pattern' and isinstance(label,str) else None
                row=base(r,task,label,normal,licenses.get(image.get('license'),'unknown'),image.get('landing_page'))
                row['source_annotation_id']=image['id'];row['rights_note']='Per-image source declaration, not a production authorization.'
                rows.append(row)
    metadata={}
    source=ROOT/'datasets/external/indo-fashion-dataset'
    for p in source.glob('*_data.json'):
        for line in p.open():
            m=json.loads(line);metadata[str((source/m['image_path']).relative_to(ROOT))]=(m,p.stem)
    for r in inventory:
        if r['dataset']=='indofashion':
            m,split=metadata.get(r['path'],({},None));label=m.get('class_label');normal=MAPPINGS['category'].get(label,'unsupported')
            row=base(r,'category',label,normal,'research_only',m.get('image_url'))
            row['original_split']=split;rows.append(row)
        elif r['dataset']=='threadflo-real':
            row=base(r,'manual_review',None,None)
            row['notes']='Needs manual product-photo eligibility and permission review; no inferred category.';rows.append(row)
    cluster(rows)
    for dataset in ('ai4culture','indofashion','threadflo-real'):
        subset=[r for r in rows if r['dataset']==dataset]
        write_rows(ROOT/'datasets/manifests'/f'{dataset}-v0.jsonl',subset)
    summary={'version':VERSION,'seed':20261007,'split_policy':'group hash 70/15/15; no original split reuse',
      'duplicates':'SHA256 + upright pixel SHA256 + pHash64 Hamming<=4 + exact source-object/image identity; connected components',
      'rows':len(rows),'groups':len({r['split_group_id'] for r in rows}),
      'quarantined':sum('Conflicting' in (r['notes'] or '') for r in rows),
      'datasets':{d:{'rows':sum(r['dataset']==d for r in rows),'eligible':dict(collections.Counter(r['normalized_label'] for r in rows if r['dataset']==d and r['eligible_for_visual_benchmark'])),'splits':dict(collections.Counter(r['split'] for r in rows if r['dataset']==d and r['eligible_for_visual_benchmark']))} for d in ('ai4culture','indofashion','threadflo-real')}}
    write_json(OUT/'results/inventory-v0/manifests.json',summary);print(json.dumps(summary,indent=2))

if __name__=='__main__':run()
