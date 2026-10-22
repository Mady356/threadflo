"""Summarize fixes without promoting new crops to human truth."""
import argparse
import collections
import json
from pathlib import Path
from .core import digest,read_rows,run_folder,write_json
from .qwen_evaluation import summarize
from .train import metrics


def motif_comparison(old_folder,new_folder):
    old=read_rows(old_folder/'results.jsonl');new=read_rows(new_folder/'results.jsonl')
    old_summary=json.loads((old_folder/'summary.json').read_text());new_summary=json.loads((new_folder/'summary.json').read_text())
    if old_summary['review_snapshot_sha256']!=new_summary['review_snapshot_sha256']:raise ValueError('Review truth changed')
    by_id={r['review_id']:r for r in new}
    if set(by_id)!={r['review_id'] for r in old}:raise ValueError('Reviewed cohort changed')
    counts=collections.defaultdict(lambda:{'n':0,'old_passed':0,'new_passed':0})
    for row in old:
        current=by_id[row['review_id']]
        a=next(c for c in row['candidates'] if c['method']=='original');b=next(c for c in current['candidates'] if c['method']=='original')
        if a['bbox']!=b['bbox'] or digest((old_folder/a['crop']).read_bytes())!=digest((new_folder/b['crop']).read_bytes()):raise ValueError('Original judged crop changed')
        if row['human_decision']!=current['human_decision']:raise ValueError('Review category changed')
        count=counts[row['human_decision']];count['n']+=1
        count['old_passed']+=int(a['quality']['status']=='SEARCHABLE_UNVERIFIED_CANDIDATE')
        count['new_passed']+=int(b['quality']['status']=='SEARCHABLE_UNVERIFIED_CANDIDATE')
    return {'exact_reviewed_original_crops':dict(counts),'all_original_crop_bytes_unchanged':True,
            'old_selected_seed_count':old_summary['v6_selected_before_review_filter'],
            'new_selected_seed_count':new_summary['v6_selected_before_review_filter'],
            'old_candidates_after_review_filter':old_summary['v6_searchable_unverified_after_filter_and_dedup'],
            'new_candidates_after_review_filter':new_summary['v6_searchable_unverified_after_filter_and_dedup'],
            'new_selected_methods':dict(collections.Counter(next(c['method'] for c in r['candidates'] if c['id']==r['selected_id']) for r in new if r['selected_id'])),
            'new_variants_from_rejected_seeds_passing':new_summary['automatic_gate_by_human_decision']['reject_as_motif']['passed'],
            'limitation':'Exploratory development filtering of already-reviewed seeds; provisional keeps are not fully accepted motifs. New variants have no human labels; retrieval and discovery recall remain unmeasured.'}


def run(run_id,motif_run,qwen_run,matching_run):
    inputs={'old_motifs':run_folder('v6-motif-extraction')/'summary.json','new_motifs':run_folder(motif_run)/'summary.json',
            'qwen':run_folder(qwen_run)/'summary.json','matching':run_folder(matching_run)/'summary.json'}
    qwen=json.loads(inputs['qwen'].read_text());matching=json.loads(inputs['matching'].read_text())
    # A failed new inference must not change the denominator of the quality
    # comparison. Requested coverage remains visible in the original summaries.
    predictions=read_rows(run_folder(qwen_run)/'predictions.jsonl')
    for dataset,task in qwen['tasks'].items():
        completed=[r for r in predictions if r['dataset']==dataset and r['status']=='EVALUATED' and r['decoder']==qwen['protocol']['challenger_decoder']]
        historical={r['source_image_id']:r for r in read_rows(run_folder(qwen['protocol']['source_run'])/f'{dataset}-qwen.jsonl')}
        classes=json.loads((run_folder(qwen['protocol']['source_run'])/f'{dataset}-training.json').read_text())['classes']
        task['matched_completed']={'images':len(completed),
            'legacy':summarize([historical[r['source_image_id']] for r in completed],classes),
            'challenger':summarize(completed,classes)}
        ids={r['source_image_id'] for r in completed}
        classifier=[r for r in read_rows(run_folder(qwen['protocol']['source_run'])/f'{dataset}-predictions.jsonl')
                    if r['model']=='dino_logistic' and r['source_image_id'] in ids]
        if len(classifier)!=len(completed):raise ValueError('Incomplete matched DINO comparison')
        task['matched_completed']['dino_logistic_forced']=metrics([r['truth'] for r in classifier],
            [r['forced_prediction'] for r in classifier],classes)
    summary={'run_id':run_id,'input_sha256':{k:digest(p.read_bytes()) for k,p in inputs.items()},
             'motifs':motif_comparison(inputs['old_motifs'].parent,inputs['new_motifs'].parent),
             'qwen':qwen['tasks'],'matching':{'comparisons':matching['comparisons'],
             'changed_match_counts':len(matching['changed_match_counts']),
             'holdout_match_counts_changed':sum(r['partition']=='holdout' for r in matching['changed_match_counts'])},
             'production_models_changed':False,'semantic_stage_fix':'Finalized before interpretation clone; successful/invalid subprocess paths regression-tested'}
    folder=run_folder(run_id)
    if (folder/'summary.json').exists() and json.loads((folder/'summary.json').read_text())!=summary:raise ValueError('Comparison input changed; choose a new run ID')
    write_json(folder/'summary.json',summary);return summary


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--run-id',required=True);parser.add_argument('--motif-run',required=True)
    parser.add_argument('--qwen-run',required=True);parser.add_argument('--matching-run',required=True)
    args=parser.parse_args();run(args.run_id,args.motif_run,args.qwen_run,args.matching_run)
