"""Outcome-blind six-candidate motif pair review pools, never design identity."""
from .core import read_rows,write_rows,digest,run_folder
from .design_benchmark import RUN

def prepare(run_id=RUN):
    folder=run_folder(run_id);reviews=read_rows(folder/'asset-reviews.jsonl')
    if any(r.get('motif_pair_reviews') for r in reviews):raise ValueError('Reviewed pair pool is immutable; create a new pool version')
    refs=[]
    for review in reviews:
        textile=next((s for s in review['surfaces'] if s.get('region_kind','textile')=='textile'),None)
        if textile:refs.append((review['source_image_id'],textile['surface_id']))
    pairs=[]
    for image,surface in sorted(refs,key=lambda x:digest(['query-v3',x]))[:20]:
        for right,rs in sorted((r for r in refs if r[0]!=image),key=lambda x:digest(['pool-v3',image,x]))[:6]:
            pairs.append({'pair_id':digest([image,surface,right,rs])[:24],'left_image':image,'left_surface':surface,
              'right_image':right,'right_surface':rs,'relation':None,'visually_similar':None,'review_status':'unreviewed','identity_claim':False})
    write_rows(folder/'motif-pairs.jsonl',pairs);print({'queries':20,'pairs':len(pairs),'labels':'unreviewed'})
    return pairs

if __name__=='__main__':prepare()
