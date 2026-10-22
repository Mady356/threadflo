"""v4 human review phase. Reuses the local review server; never creates human labels."""
import argparse
import copy
import html
import json
from datetime import datetime, timezone
from .core import read_rows, write_rows, write_json, run_folder, digest
from .design_schema import VOCAB as V3_VOCAB

RUN = 'v4-design-ground-truth'
HISTORY = ('v0-first', 'v0-real-pdf', 'v1-pretrained-bakeoff', 'v2-grounded-surfaces', 'v3-visual-design')
VOCAB = copy.deepcopy(V3_VOCAB)
VOCAB['relative_scale'].insert(3, 'mixed')
VOCAB['ground_color_family'][0:0] = ['beige', 'multicolor']
VOCAB['pair_relation'] = ['SAME_BROAD_MOTIF', 'VISUALLY_SIMILAR', 'DIFFERENT', 'UNCERTAIN']
FIELDS = ('motif_family', 'arrangement', 'density', 'relative_scale', 'ground_color_family', 'visibility')


def select_surfaces(rows, reviews, count=50):
    """One surface per duplicate group; stratify by existing photo-form tags only."""
    tags = ('multi_surface', 'plain_textile', 'folded_textile', 'partial_garment', 'full_garment', 'close_up')
    counts = {t: sum(t in reviews[r['source_image_id']].get('photo_types', []) for r in rows) for t in tags}
    ordered = sorted(rows, key=lambda r: (
        -sum(1 / max(1, counts[t]) for t in tags if t in reviews[r['source_image_id']].get('photo_types', [])),
        digest(['v4-surface', r['source_image_id']])))
    seen, chosen = set(), []
    for r in ordered:
        if r['split_group_id'] in seen:
            continue
        surfaces = [s for s in reviews[r['source_image_id']]['surfaces'] if s.get('region_kind', 'textile') == 'textile']
        if not surfaces:
            continue
        s = min(surfaces, key=lambda s: digest(['v4-patch', r['source_image_id'], s['surface_id']]))
        seen.add(r['split_group_id'])
        chosen.append({'image_id': r['source_image_id'], 'surface_id': s['surface_id'],
                       'split_group_id': r['split_group_id'], 'partition': r['benchmark_partition']})
        if len(chosen) == count:
            break
    return chosen


def verify_history(folder):
    from .grounded_surfaces import file_inventory
    frozen = json.loads((folder / 'historical-inventory.json').read_text())
    for name, expected in frozen.items():
        if file_inventory(run_folder(name)) != expected:
            raise ValueError('Historical run changed: ' + name)


def prepare(run_id=RUN):
    if not run_id.startswith('v4-'):
        raise ValueError('Use an isolated v4 run ID')
    folder = run_folder(run_id)
    if folder.exists():
        if not (folder / 'ground-truth-protocol.json').exists():
            raise ValueError('Existing directory is not a v4 review phase')
        verify_history(folder)
        return folder
    from .grounded_surfaces import file_inventory
    source = run_folder('v3-visual-design')
    rows = read_rows(source / 'source-real-manifest.jsonl')
    reviews = {r['source_image_id']: r for r in read_rows(run_folder('v1-pretrained-bakeoff') / 'asset-reviews.jsonl')}
    reviews.update({r['source_image_id']: r for r in read_rows(source / 'asset-reviews.jsonl')})
    groups = read_rows(run_folder('v2-grounded-surfaces') / 'grouping-review-queue.jsonl')
    group_ids = {r['image_id'] for r in groups}
    cohort = select_surfaces(rows, reviews)
    exhaustive = {r['image_id'] for r in sorted(cohort, key=lambda r: digest(['v4-exhaustive', r]))[:25]}
    by_image = {r['image_id']: r['surface_id'] for r in cohort}
    # Retain all 97 source photos so the original 120-pair pool remains accessible.
    candidates = [{**r, 'grouping_queue': r['source_image_id'] in group_ids,
                   'design_surface_id': by_image.get(r['source_image_id']),
                   'exhaustive_queue': r['source_image_id'] in exhaustive} for r in rows]
    copied = []
    for r in rows:
        review = copy.deepcopy(reviews[r['source_image_id']])
        review['source_review_version'] = review.get('review_version')
        review['review_version'] = 0
        review['label_events'] = []
        for s in review['surfaces']:
            if s.get('region_kind') == 'decoration':
                s['region_label'] = {'field': 'mixed_region', 'focal_motif': 'focal_region',
                                     'plain_region': 'plain_field', 'unknown': 'unknown_region'}.get(s.get('region_label'), s.get('region_label'))
                s['legacy_partial_region'] = True
        copied.append(review)
    write_json(folder / 'historical-inventory.json', {n: file_inventory(run_folder(n)) for n in HISTORY})
    write_json(folder / 'ground-truth-protocol.json', {
        'version': 'human-ground-truth-v4.0', 'source_run': 'v3-visual-design',
        'grouping_target': len(group_ids), 'surface_target': len(cohort), 'exhaustive_image_target': len(exhaustive),
        'selection': 'Existing photo-form diversity, stable hash, one surface per duplicate group; motif diversity unverified',
        'splits': 'Inherited frozen v2 development/holdout; no reshuffling; product identity unknown',
        'holdout_caveat': 'v3 color holdout already inspected. Future tuned color comparisons need a fresh confirmatory cohort.',
        'human_truth': 'Only matching server-recorded per-label confirmations in this phase; inherited labels are context',
        'training_allowed': False, 'production_training_allowed': False, 'foundation_training': False,
        'evaluation_status': 'WAITING_FOR_HUMAN_LABELS'})
    write_rows(folder / 'surface-review-queue.jsonl', cohort)
    write_rows(folder / 'grouping-review-queue.jsonl', groups)
    write_rows(folder / 'motif-pairs.jsonl', read_rows(source / 'motif-pairs.jsonl'))
    write_rows(folder / 'pdf-candidates.jsonl', candidates)
    write_rows(folder / 'asset-reviews.jsonl', copied)
    from .review_real_assets import refresh
    refresh(run_id)
    report(run_id)
    return folder


def label_values(review):
    values = {}
    for s in review.get('surfaces', []):
        sid = s['surface_id']
        if s.get('region_kind', 'textile') == 'textile':
            values[(sid, 'surface_group_id')] = s.get('surface_group_id') or None
            d = s.get('design_review', {})
            for key in (*FIELDS, 'accent_color_families', 'display_shade', 'coverage_exhaustive'):
                if key in d:
                    values[(sid, key)] = d[key]
        elif s.get('region_kind') == 'decoration':
            values[(sid, 'internal_region')] = {k: s.get(k) for k in ('segmentation', 'parent_surface_id', 'region_label')}
    for rating in review.get('region_usefulness', []):
        values[(rating['region_id'], 'usefulness')] = rating['rating']
    for pair in review.get('motif_pair_reviews', []):
        values[(pair['pair_id'], 'pair_relation')] = pair['relation']
    return values


def confirmed(review):
    values = label_values(review)
    latest = {(e['entity_id'], e['field']): e for e in review.get('label_events', [])}
    return {key: e for key, e in latest.items() if e.get('confirmed_by_human') is True
            and key in values and e['value'] == values[key]}


def validate_new(review, row, previous, pairs, prediction):
    if review.get('review_version') != previous.get('review_version', 0):
        raise ValueError('Review changed in another tab; reload before saving')
    # Textile geometry stays frozen; region annotations can be added/refined separately.
    geometry = lambda r: {s['surface_id']: s['segmentation'] for s in r.get('surfaces', []) if s.get('region_kind', 'textile') != 'decoration'}
    if geometry(review) != geometry(previous):
        raise ValueError('Textile and ignore polygons are frozen in this phase; annotate internal regions only')
    textile_ids = {s['surface_id'] for s in review['surfaces'] if s.get('region_kind', 'textile') == 'textile'}
    for s in review['surfaces']:
        d = s.get('design_review', {})
        for key in FIELDS:
            if d.get(key) is not None and d[key] not in VOCAB[key]:
                raise ValueError('Invalid ' + key)
        if not isinstance(d.get('accent_color_families', []), list) or any(c not in VOCAB['ground_color_family'] for c in d.get('accent_color_families', [])):
            raise ValueError('Invalid accent colors')
        if len(str(d.get('display_shade', ''))) > 80:
            raise ValueError('Display shade too long')
        if not isinstance(d.get('coverage_exhaustive', False), bool):
            raise ValueError('Exhaustive coverage must be boolean')
        if s.get('region_kind') == 'decoration' and not s.get('legacy_partial_region'):
            if s.get('parent_surface_id') not in textile_ids or s.get('region_label') not in VOCAB['region_type']:
                raise ValueError('Internal region requires a valid textile parent and neutral label')
    valid_pairs = {p['pair_id'] for p in pairs if p['left_image'] == row['source_image_id']}
    for p in review.get('motif_pair_reviews', []):
        if p.get('pair_id') not in valid_pairs or p.get('relation') not in VOCAB['pair_relation']:
            raise ValueError('Invalid motif pair review')
    region_ids = {r['region_id'] for s in prediction.get('surfaces', []) for r in s.get('regions', [])}
    for r in review.get('region_usefulness', []):
        if r.get('region_id') not in region_ids or r.get('rating') not in VOCAB['usefulness']:
            raise ValueError('Invalid candidate usefulness review')


def record_confirmations(run_id, review, previous):
    """Client cannot supply provenance; confirmation values must match submitted labels."""
    values, old = label_values(review), label_values(previous)
    events = copy.deepcopy(previous.get('label_events', []))
    timestamp = datetime.now(timezone.utc).isoformat()
    confirmations = review.pop('label_confirmations', [])
    if not isinstance(confirmations, list) or len(confirmations) > 500:
        raise ValueError('Invalid label confirmations')
    if confirmations and review.get('reviewer_kind') != 'human':
        raise ValueError('Assistant suggestions cannot be confirmed as human truth')
    for c in confirmations:
        key = (c.get('entity_id'), c.get('field'))
        if key not in values or c.get('confirmed_by_human') is not True or c.get('value') != values[key]:
            raise ValueError('Each confirmed value must match its current label')
        entity, field = key
        if values[key] is None and field not in ('surface_group_id', 'display_shade'):
            raise ValueError('Choose a label, unknown or not_assessable before confirming')
        events.append({'reviewer': review['reviewer'], 'timestamp': timestamp, 'benchmark_run_id': run_id,
                       'source_image_id': review['source_image_id'], 'entity_id': entity,
                       'surface_id': values[key].get('parent_surface_id') if field == 'internal_region' else entity if field not in ('usefulness', 'pair_relation') else None,
                       'region_id': entity if field in ('usefulness', 'internal_region') else None,
                       'field': field, 'label_version': previous.get('review_version', 0) + 1,
                       'previous_value': old.get(key), 'value': copy.deepcopy(values[key]),
                       'review_source': 'local_explicit_human_confirmation', 'confirmed_by_human': True,
                       'predictions_seen': review.get('design_predictions_seen') is True})
    # A changed draft revokes the old confirmation, even if a later draft returns to that value.
    for key in old.keys() | values.keys():
        if old.get(key) != values.get(key) and not any((c['entity_id'], c['field']) == key for c in confirmations):
            events.append({'entity_id': key[0], 'field': key[1], 'value': values.get(key),
                           'previous_value': old.get(key), 'confirmed_by_human': False, 'timestamp': timestamp,
                           'reviewer': review['reviewer'], 'benchmark_run_id': run_id,
                           'source_image_id': review['source_image_id'], 'surface_id': None, 'region_id': None,
                           'label_version': previous.get('review_version', 0) + 1, 'review_source': 'unconfirmed_draft'})
    review['label_events'] = events
    truth = confirmed(review)
    regions_changed = {k for k in old.keys() | values.keys() if k[1] == 'internal_region' and old.get(k) != values.get(k)}
    if regions_changed:
        affected = {v.get('parent_surface_id') for k in regions_changed for v in (old.get(k), values.get(k)) if isinstance(v, dict)}
        for sid in affected:
            key = (sid, 'coverage_exhaustive')
            if key in truth and truth[key]['value'] is True and not any((c['entity_id'], c['field']) == key for c in confirmations):
                raise ValueError('Region edits require reconfirming exhaustive coverage or setting it false')
    for s in review['surfaces']:
        sid = s['surface_id']
        if (sid, 'coverage_exhaustive') in truth and truth[(sid, 'coverage_exhaustive')]['value'] is True:
            regions = [r for r in review['surfaces'] if r.get('region_kind') == 'decoration']
            if any(r.get('legacy_partial_region') or not r.get('parent_surface_id') for r in regions):
                raise ValueError('Resolve legacy region parents before confirming exhaustive coverage')
            if any((r['surface_id'], 'internal_region') not in truth for r in regions if r.get('parent_surface_id') == sid):
                raise ValueError('Confirm each internal region before confirming exhaustive coverage')
    return review


def report(run_id=RUN):
    folder = run_folder(run_id)
    verify_history(folder)
    rows = read_rows(folder / 'pdf-candidates.jsonl')
    reviews = {r['source_image_id']: r for r in read_rows(folder / 'asset-reviews.jsonl')}
    queue = read_rows(folder / 'surface-review-queue.jsonl')
    coverage = {k: 0 for k in (*FIELDS, 'accent_color_families', 'grouping_images', 'exhaustive_images', 'usefulness', 'motif_pairs')}
    results = []
    for row in rows:
        r = reviews[row['source_image_id']]
        truth = confirmed(r)
        textiles = [s for s in r['surfaces'] if s.get('region_kind', 'textile') == 'textile']
        if row.get('grouping_queue') and textiles and all((s['surface_id'], 'surface_group_id') in truth and s.get('surface_group_id') for s in textiles):
            coverage['grouping_images'] += 1
        sid = row.get('design_surface_id')
        for key in (*FIELDS, 'accent_color_families'):
            coverage[key] += (sid, key) in truth
        if row.get('exhaustive_queue') and textiles and all(truth.get((s['surface_id'], 'coverage_exhaustive'), {}).get('value') is True for s in textiles):
            coverage['exhaustive_images'] += 1
        coverage['usefulness'] += sum(k[1] == 'usefulness' for k in truth)
        coverage['motif_pairs'] += sum(k[1] == 'pair_relation' for k in truth)
        results.append({'image_id': row['source_image_id'], 'partition': row['benchmark_partition'],
                        'confirmed_labels': list(truth.values()), 'status': 'ANNOTATION_ONLY'})
    tasks = ('physical_grouping', 'color', 'motif_family', 'arrangement', 'density', 'scale', 'internal_regions', 'texture')
    summary = {'run_id': run_id, 'status': 'ANNOTATION_PHASE_NOT_SCORED', 'human_label_coverage': coverage,
               'targets': {'grouping_images': 40, 'design_surfaces': len(queue), 'exhaustive_images': 25, 'motif_pairs': 120},
               'training_decisions': {t: 'NEEDS_MORE_DATA' for t in tasks},
               'texture_note': 'Measurement-only by scope; no semantic/material classifier authorized.',
               'dinov3': 'NOT_EVALUATED', 'foundation_fine_tuning_justified': False,
               'scoring_note': 'New human confirmations required before evaluation. No model scores inferred from coverage.'}
    write_rows(folder / 'results.jsonl', results)
    write_json(folder / 'summary.json', summary)
    esc = html.escape
    body = '<h1>Threadflo · v4 human ground truth</h1><p>Annotation phase — no new quality scores yet. Existing v0–v3 results preserved.</p>'
    body += '<h2>Human label coverage</h2><table>' + ''.join(f'<tr><th>{esc(k)}</th><td>{v}</td></tr>' for k, v in coverage.items()) + '</table>'
    body += '<p>Targets: 40 grouping images; 50 unique textile surfaces; 25 exhaustive images; 120 pairs. Unknown and not-assessable confirmations count as review, not class evidence.</p>'
    body += '<p>Historical color holdout has already been inspected. Future tuned comparisons on it are exploratory, not a fresh confirmatory test.</p>'
    for name in ('Physical grouping', 'Color', 'Motif', 'Arrangement', 'Density', 'Scale', 'Internal regions', 'DINO representation'):
        body += f'<h2>{name} results</h2><p>NOT_EVALUATED in this phase. Human review and a frozen evaluation configuration are required.</p>'
    body += '<h2>Text sensitivity</h2><p>No OCR or new inference. See the unchanged <a href="../v3-visual-design/report.html">v3 measurements</a>; neutral occlusion is not proof of text reading.</p>'
    body += '<h2>Training decisions</h2><p>NEEDS_MORE_DATA for each design task. Texture remains measurement-only. No foundation training justified.</p><h2>Review gallery</h2>'
    for q in queue:
        iid = q['image_id']
        labels = {k[1]: e['value'] for k, e in confirmed(reviews[iid]).items() if k[0] == q['surface_id']}
        body += f'<article><h3>{esc(iid)} · {esc(q["surface_id"])}</h3><p>{esc(q["partition"])} · Human labels: {esc(json.dumps(labels)) if labels else "pending"}.</p>'
        for file, caption in [('input.png', 'Original photograph'), ('score-human.png', 'Existing human-confirmed coarse surfaces'), ('score-grouped.png', 'Frozen v2 predicted grouping'), ('internal.png', 'Frozen v3 internal-region candidate')]:
            body += f'<figure><img loading="lazy" src="../v3-visual-design/gallery/{iid}/{file}" alt="{caption}"><figcaption>{caption}</figcaption></figure>'
        body += '</article>'
    (folder / 'report.html').write_text('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Threadflo v4 human ground truth</title><style>body{font:16px system-ui;max-width:1200px;margin:32px auto;padding:16px}th{text-align:left;padding:6px}article{border-top:1px solid #ccc;padding:16px}figure{display:inline-block;width:22%;margin:1%}img{width:100%}@media(max-width:700px){figure{width:46%}}</style>' + body)
    return summary


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--run-id', default=RUN)
    p.add_argument('--phase', choices=['prepare', 'report', 'serve'], default='prepare')
    p.add_argument('--port', type=int, default=3044)
    a = p.parse_args()
    if a.phase == 'prepare':
        print(prepare(a.run_id))
    elif a.phase == 'report':
        print(json.dumps(report(a.run_id), indent=2))
    else:
        from .review_real_assets import serve
        prepare(a.run_id)
        serve(a.run_id, a.port)
