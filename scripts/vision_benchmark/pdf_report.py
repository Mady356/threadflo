"""PDF-source and real-only report sections, consumed by the existing report."""
import collections
import html
import json
from .core import REVIEW
from .review_real_assets import rows_if

def build(folder,traces,records):
    path=folder/'pdf-extraction.json'
    if not path.exists():return None,''
    extraction=json.loads(path.read_text());assets=rows_if(folder/'real-manifest.jsonl') or rows_if(folder/'pdf-candidates.jsonl')
    eligibility={r['source_image_id']:r for r in rows_if(folder/'asset-reviews.jsonl')}
    ids={r['source_image_id'] for r in assets};approved=[r for r in assets if r['eligible_for_visual_benchmark']]
    reviews=[r for r in rows_if(folder/'manual-reviews.jsonl') if r['source_image_id'] in {r['source_image_id'] for r in approved} and r.get('reviewer')]
    quality=[r for r in reviews if any(r.get(k) is not None for k in REVIEW)]
    counts=collections.Counter(t for r in quality for t in set(r.get('failure_tags',[])))
    rated_claims=[r['unsupported_claim'] for r in quality if r.get('unsupported_claim') is not None]
    annotations=rows_if(folder/'surface-annotations.jsonl')
    sources=[]
    for s in extraction['sources']:
        own=[r for r in assets if r['source_file_sha256']==s['source_file_sha256']]
        sources.append({**s,'approved_product_photos':sum(r['eligible_for_visual_benchmark'] for r in own),
          'reviewed_rejected':sum(eligibility.get(r['source_image_id'],{}).get('eligibility')=='EXCLUDE' for r in own),
          'text_sensitivity_only':sum(r['eligibility']=='TEXT_SENSITIVITY_ONLY' and not r.get('duplicate_of') for r in own),
          'pending_review':sum(r['eligibility']=='MANUAL_REVIEW_REQUIRED' for r in own),
          'pending_unique_candidates':sum(r['eligibility']=='MANUAL_REVIEW_REQUIRED' and not r.get('duplicate_of') for r in own)})
    summary={'sources':sources,'approved_unique_photos':len(approved),
      'pipeline_evaluated':sum(t['id'] in {r['source_image_id'] for r in approved} and 'PIPELINE_FAILURE' not in t.get('failures',[]) for t in traces),
      'quality_reviewed':len(quality),'human_quality_reviewed':sum(r.get('reviewer_kind')=='human' for r in quality),
      'review_provenance':dict(collections.Counter(r.get('reviewer_kind','unspecified') for r in quality)),
      'ratings':{k:{'assessed':sum(r.get(k) is not None for r in quality),'counts':dict(collections.Counter(r[k] for r in quality if r.get(k) is not None))} for k in REVIEW},
      'failures':[{'failure':t,'count':n,'reviewed_denominator':len(quality),'fraction':n/len(quality) if quality else None} for t,n in counts.most_common()],
      'unsupported_claim_rate':sum(rated_claims)/len(rated_claims) if rated_claims else None,'unsupported_claim_denominator':len(rated_claims),
      'photo_types':dict(collections.Counter(t for r in approved for t in eligibility.get(r['source_image_id'],{}).get('photo_types',[]))),
      'photo_type_assessed':sum(bool(eligibility.get(r['source_image_id'],{}).get('photo_types')) for r in approved),
      'category_accuracy':'NOT_EVALUATED: no adjudicated category labels',
      'dino_domain_degradation':'NOT_EVALUATED: no paired labeled real category/pattern test',
      'human_surface_masks':sum(s.get('review_status')=='human_verified' for a in annotations for s in a['surfaces']),
      'assistant_surface_drafts':sum(s.get('review_status')=='assistant_draft' for a in annotations for s in a['surfaces']),
      'visible_text':dict(collections.Counter(str(eligibility.get(r['source_image_id'],{}).get('has_visible_text')) for r in approved)),
      'historical_baseline':'v0-first (unchanged; external metrics not rerun)'}
    esc=lambda v:html.escape(str(v))
    pretty=lambda v:'<pre>'+esc(json.dumps(v,indent=2))+'</pre>'
    body='<section><h2>Real PDF sources</h2><p>Embedded photograph pixels only; no PDF text or OCR. Rights unknown; no production training. <a href="../v0-first/report.html">Historical external benchmark (unchanged)</a></p>'
    for s in sources:
        body+='<h3>'+esc(s['source_file'])+'</h3><table><tr><th>Pages</th><th>Raster occurrences</th><th>Candidate photos</th><th>Auto rejected</th><th>Approved unique</th><th>Pending unique</th><th>Duplicate copies</th><th>Fallback pages</th></tr><tr>'+''.join('<td>'+esc(s[k] if k!='render_fallback_pages' else len(s[k]))+'</td>' for k in ['pages','embedded_raster_occurrences','candidate_photos','automatically_rejected','approved_product_photos','pending_unique_candidates','duplicate_copies','render_fallback_pages'])+'</tr></table><details><summary>Extraction provenance, limits and failures</summary>'+pretty(s)+'</details>'
    body+='</section><section><h2>Real Threadflo-style images</h2><p>Review denominators exclude unassessed images. Assistant audits are not human ground truth. Image-form tags overlap. High category confidence is not category accuracy.</p>'
    body+=f'<p><b>{len(approved)} approved unique photos · {summary["pipeline_evaluated"]} pipeline runs · {len(quality)} quality reviews · {summary["human_quality_reviewed"]} human quality reviews · {summary["human_surface_masks"]} human surface masks</b></p>'
    body+='<table><tr><th>Observation</th><th>Assessed</th><th>Ratings</th></tr>'
    for key,value in summary['ratings'].items():body+='<tr><td>'+esc(key.replace('_',' '))+'</td><td>'+str(value['assessed'])+'</td><td>'+esc(' · '.join(f'{k}: {v}' for k,v in value['counts'].items()) or 'Not assessed')+'</td></tr>'
    body+='</table><h3>Real-only failure breakdown</h3><table><tr><th>Failure</th><th>Count / reviewed</th></tr>'
    for failure in summary['failures']:body+='<tr><td>'+esc(failure['failure'])+'</td><td>'+f'{failure["count"]} / {failure["reviewed_denominator"]}'+'</td></tr>'
    body+='</table><p>Image forms: '+esc(' · '.join(f'{k.replace("_"," ")}: {v}' for k,v in summary['photo_types'].items()))+'</p><p>Category accuracy and DINO domain degradation: <b>NOT EVALUATED</b>—no adjudicated real labels. Unsupported claims: '+('not assessed' if summary['unsupported_claim_rate'] is None else str(summary['unsupported_claim_rate']))+'.</p><details><summary>Full real-only measurements and review provenance</summary>'+pretty(summary)+'</details></section>'
    by_id={t['id']:t for t in traces};review_by={r['source_image_id']:r for r in quality}
    body+='<section><h2>PDF-derived real photo gallery</h2><div class="cards">'
    for row in approved:
        id=row['source_image_id'];t=by_id.get(id,{});surfaces=t.get('result',{}).get('surfaceAnalysis',{}).get('surfaces',[])
        body+='<article><p>'+esc(f'{row["source_file"]} · page {row["source_page"]} · image {row["pdf_image_index"]}')+'</p>'
        if t.get('result'):
            body+='<div class="images">'+''.join(f'<figure><img loading="lazy" src="gallery/{id}/{file}" alt="{label}"><figcaption>{label}</figcaption></figure>' for file,label in [('input.png','Recovered photo'),('surface.svg','Surface proposals'),('decoration.svg','Decoration proposals')])+'</div>'
        body+='<p>Surfaces: '+str(len(surfaces))+' · colors: '+esc(', '.join(s.get('observedPhotoColor',{}).get('dominantVisualFamily','unknown') for s in surfaces))+'</p><p>Patterns: '+esc(', '.join(s.get('pattern',{}).get('arrangement','unknown') for s in surfaces))+'</p>'
        for r in records:
            if r['source_image_id']==id:body+='<p>'+esc(f'{r.get("task","")} · {r["model"]}: {r.get("prediction",r.get("status"))}')+'</p>'
        review=review_by.get(id)
        body+='<p>Qwen: '+esc(t.get('qwenStatus','NOT_EVALUATED'))+'</p><h4>Manual review</h4>'
        if review:
            body+='<p>'+esc(' · '.join(k.replace('_',' ')+': '+str(review.get(k)) for k in REVIEW if review.get(k) is not None))+'</p><p><b>Failures:</b> '+esc(', '.join(review.get('failure_tags',[])) or 'None assigned')+'</p><p>'+esc(review.get('notes') or '')+'</p><p>Reviewer: '+esc(review.get('reviewer'))+'</p>'
        else:body+='<p>Unreviewed</p>'
        body+='<details><summary>Unreviewed canonical suggestions and full trace</summary>'+pretty(t.get('resolver'))+f'<a href="gallery/{id}/trace.json">Full stage trace, SAM masks/prompts and DINO embeddings</a></details></article>'
    return summary,body+'</div></section>'
