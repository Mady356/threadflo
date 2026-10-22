"""Offline native-crop and retrieval inspection page; no edits to frozen experiments."""
from collections import Counter
import html
import json
from PIL import Image, ImageDraw
from .core import read_rows, run_folder, write_json
from .motif_v6 import RUN


def generate():
    folder=run_folder(RUN);rows=read_rows(folder/'results.jsonl')
    summary=json.loads((folder/'summary.json').read_text())
    matches=json.loads((folder/'matches.json').read_text())
    pairs=json.loads((folder/'pair-evaluation.json').read_text())
    esc=lambda x:html.escape(str(x))
    lookup={c['id']:c for r in rows for c in r['candidates']}
    judgments={frozenset((p['source_id'],p['target_id'])):p['decision'] for p in pairs}
    def picture(path,label,cls=''):
        return f'<figure class="{cls}"><a href="{esc(path)}" target="_blank"><img loading="lazy" src="{esc(path)}" alt="{esc(label)}"></a><figcaption>{esc(label)}</figcaption></figure>'
    cards=[]
    for r in rows:
        source=f'assets/{r["source_id"]}/input.png'
        variants=[]
        for c in r['candidates']:
            q=c['quality'];overlay=Image.open(folder/source).convert('RGB');draw=ImageDraw.Draw(overlay)
            for i,o in enumerate(c['occurrences']):
                draw.rectangle(o['bbox'],outline='#ff2070',width=2)
                draw.text(o['bbox'][:2],str(i+1),fill='white',stroke_width=1,stroke_fill='black')
            draw.rectangle(c['bbox'],outline='#00c8c8',width=2)
            path=f'assets/{r["source_id"]}/{c["id"]}-occurrences.png';overlay.save(folder/path)
            variants.append('<div class="variant">'+picture(c['crop'],f'{c["method"]}: {q["native_width"]} × {q["native_height"]} native px')+
                f'<p>{esc(q["status"])}<br>{len(c["occurrences"])} proposed repeats</p>'+picture(path,'Magenta: proposed occurrences; teal: representative crop')+
                f'<details><summary>Quality diagnostics and boxes</summary><pre>{esc(json.dumps({"quality":q,"occurrences":c["occurrences"]},indent=2))}</pre></details></div>')
        cards.append(f'<article id="{r["review_id"]}" data-decision="{r["human_decision"]}"><h3>{r["review_id"]} · {r["human_decision"]}</h3><p>{esc(r["human_reason"])}</p>'+picture(source,f'Original photo: {r["original_source_size"]} native pixels','source')+
            f'<div class="row">{"".join(variants)}</div><p>Selected: {esc(r["selected_id"])}. Human-approved v5 decision is unchanged. No human approval is inferred for the new crop.</p></article>')
    searches=[]
    for m in matches:
        query=lookup[m['query_id']];content=[]
        for method,items in m['rankings'].items():
            targets=[]
            for rank,t in enumerate(items,1):
                judgment=judgments.get(frozenset((query['source_id'],t['target_source'])),'UNREVIEWED')
                scoretext=' · '.join(f'{k}: {v:.3f}' for k,v in t['scores'].items() if isinstance(v,float))
                targets.append('<div class="variant">'+picture(t['target_crop'],f'#{rank} {t["target_id"]}')+
                    picture(f'assets/{t["target_source"]}/input.png','Target source photo')+
                    f'<p>{esc(scoretext)}</p><p>Approved whole-photo pair judgment: {esc(judgment)}. Not localized identity truth.</p></div>')
            content.append(f'<details><summary>{method} · top {len(items)}</summary><div class="row">{"".join(targets)}</div></details>')
        searches.append(f'<article><h3>Query {m["query_id"]}</h3><div class="row">'+picture(m['query_crop'],'Query crop')+
            picture(f'assets/{query["source_id"]}/input.png','Query source photo')+'</div>'+''.join(content)+'</article>')
    dimensions=[(c['quality']['native_width'],c['quality']['native_height']) for r in rows for c in r['candidates']]
    report_stats={'variant_counts':dict(Counter(c['method'] for r in rows for c in r['candidates'])),
        'selected_methods':dict(Counter(next((c['method'] for c in r['candidates'] if c['id']==r['selected_id']),'NONE') for r in rows)),
        'source_native_sizes':sorted({tuple(r['original_source_size']) for r in rows}),
        'native_min_side_range':[min(min(d) for d in dimensions),max(min(d) for d in dimensions)],
        'sam_failure_images':len({r['source_id'] for r in rows if r['sam_error']}),
        'crop_quality_improvement':'NOT_EVALUATED: new crops are not human-reviewed',
        'gate_warning':'Five of seven rejected v5 seeds produced gate-passing variants; explicit human exclusion is still needed.'}
    write_json(folder/'report-diagnostics.json',report_stats)
    document='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo v6 motif extraction</title>
    <style>body{font:16px system-ui;color:#182635;background:#f1f4f7;margin:0}main{max-width:1400px;margin:auto;padding:24px}header,article,.panel{background:white;border:1px solid #dce3ea;border-radius:14px;padding:20px;margin:16px 0}h1{font-size:32px;margin:8px 0}h2{margin-top:32px}.row{display:flex;flex-wrap:wrap;gap:16px}.variant{flex:1 1 230px;max-width:310px;overflow-wrap:anywhere;border:1px solid #dde5eb;padding:12px;border-radius:10px}figure{margin:0 0 12px}img{max-width:100%;max-height:280px;object-fit:contain;background:#e9eef2}.source{max-width:340px}figcaption{font-size:13px;color:#4b5968}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}summary{cursor:pointer;padding:12px;background:#edf3f8;border-radius:8px;margin:8px 0}.warning{border-left:5px solid #bc6a21;padding:12px;background:#fff3dd}nav{display:flex;gap:20px;flex-wrap:wrap}a{color:#156579}select{font:inherit;padding:8px}.stats{display:flex;gap:20px;flex-wrap:wrap}.stats b{font-size:30px;display:block}article[hidden]{display:none}@media(max-width:500px){main{padding:10px}h1{font-size:25px}.variant{max-width:100%;min-width:0}}
    </style><main><header><p>THREADFLO · BENCHMARK ONLY</p><h1>Design Fingerprint v6</h1><p>Native-pixel motif recropping, repeated-occurrence candidates, and structure-versus-color retrieval.</p>
    <div class="stats"><div><b>32</b>reviewed v5 crops</div><div><b>48</b>approved decisions</div><div><b>18</b>unverified search candidates</div><div><b>0</b>independent validation images</div></div>
    <p>Provenance: assistant-proposed, explicitly user-reviewed and approved. Not blinded or authenticated reviewer events.</p><nav><a href="#comparisons">Crop comparisons</a><a href="#retrieval">Retrieval diagnostics</a><a href="#metrics">Metrics and limits</a></nav></header>
    <div class="warning">No measured improvement claim. The automatic gate still passed variants from 5 of 7 rejected v5 seeds. No approved positive motif pairs exist, so cross-color retrieval accuracy is NOT_EVALUATED.</div>
    <section id="comparisons"><h2>Before / after crop comparisons</h2><label>Filter approved v5 decision <select id="filter"><option value="all">All decisions</option><option>provisional_keep</option><option>needs_better_crop</option><option>reject_as_motif</option><option>duplicate_proposal</option></select></label>'''+''.join(cards)+'''</section>
    <section id="retrieval"><h2>Retrieval diagnostics</h2><p>Actual crops, five independently ranked representations. Scores are uncalibrated similarities, never probabilities of identity. Same-photo matches excluded; cross-photo near duplicates may remain, so this is not holdout evaluation.</p>'''+''.join(searches)+'''</section>
    <section id="metrics"><h2>Metrics and limits</h2><div class="panel"><p>All 32 reviewed seeds are development evidence. 67 unlabeled, page/group-disjoint images are reserved, but share the PDF domain and prior prediction exposure. None establishes independent generalization.</p>
    <p>Boundary completeness and intrinsic layout remain unverified/NOT_COMPARABLE. DINO uses normal input resizing; saved crops retain native source pixels. Larger context does not restore missing detail. This is seeded crop refinement, not new whole-image discovery.</p>
    <details><summary>Summary and runtime</summary><pre>'''+esc(json.dumps(summary,indent=2))+'''</pre></details><details><summary>Method diagnostics</summary><pre>'''+esc(json.dumps(report_stats,indent=2))+'''</pre></details><details><summary>Exact approved pair categories</summary><pre>'''+esc(json.dumps(pairs,indent=2))+'''</pre></details></div></section>
    <script>document.querySelector('#filter').addEventListener('change',e=>{document.querySelectorAll('[data-decision]').forEach(card=>card.hidden=e.target.value!=='all'&&card.dataset.decision!==e.target.value)});</script></main></html>'''
    (folder/'report.html').write_text(document)
    summary['report_diagnostics']=report_stats
    summary['storage_bytes_including_gallery']=sum(p.stat().st_size for p in folder.rglob('*') if p.is_file())
    write_json(folder/'summary.json',summary)
    print(json.dumps(report_stats,indent=2))


if __name__=='__main__':generate()
