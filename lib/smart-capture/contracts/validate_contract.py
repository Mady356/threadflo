"""Offline reference validation for the proposed capture/clothing contracts.

Requires jsonschema with Draft202012Validator. This checks JSON shape and selected
semantic invariants. It does NOT verify identity, permissions, evidence truth,
storage objects, measurement calibration, or model accuracy. Enforce those in
Threadflo's existing authenticated services. No network requests are made.
"""
from __future__ import annotations
import argparse
import json
from decimal import Decimal
from pathlib import Path
from typing import Any
from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parent
REGISTRY = json.loads((ROOT/'clothing-vocabulary.v1.json').read_text())
ATTRS = {a['key']: a for a in REGISTRY['attributes']}

class ContractError(ValueError):
    pass

def check(condition: bool, message: str) -> None:
    if not condition:
        raise ContractError(message)

def validate_shape(data: dict[str, Any], filename: str) -> None:
    schema = json.loads((ROOT/filename).read_text())
    Draft202012Validator.check_schema(schema)
    errors = list(Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(data))
    if errors:
        e = errors[0]
        path = '/'.join(map(str, e.absolute_path)) or '<root>'
        # Error instances can contain sensitive data, so deliberately do not echo them.
        raise ContractError(f'{filename}: invalid value at {path}; violated {e.validator}')

def indexed(rows: list[dict], key: str) -> dict[str, dict]:
    result = {row[key]: row for row in rows}
    check(len(result) == len(rows), f'Duplicate {key}')
    return result

def target_key(target: dict, attribute: str) -> tuple[str, str | None, str]:
    return (target['component_id'], target['region_id'], attribute)

def check_box(box: dict | None) -> None:
    if box:
        check(box['x'] + box['width'] <= 1.00000001, 'Evidence box exceeds image width')
        check(box['y'] + box['height'] <= 1.00000001, 'Evidence box exceeds image height')

def accepted_projection(data: dict) -> dict[tuple[str, str | None, str], dict]:
    """Derive catalogue choices. Pending new observations never overwrite choices."""
    obs = {o['observation_id']:o for o in data['observations']}
    result: dict[tuple[str, str | None, str], dict] = {}
    for event in sorted(data['review_events'], key=lambda e:e['sequence']):
        k = target_key(event['target'],event['attribute_key'])
        if event['action'] == 'accept':
            result[k] = obs[event['observation_id']]
        elif event['action'] == 'clear':
            result.pop(k,None)
    return result

def validate_profile(data: dict) -> None:
    validate_shape(data, 'clothing-profile.schema.json')
    subject = data['subject']
    if subject['scope'] == 'design':
        check(all(subject[k] is None for k in ('variant_id','lot_id','piece_id')), 'Design scope cannot claim a narrower identity')
    elif subject['scope'] == 'variant':
        check(subject['variant_id'] is not None and subject['lot_id'] is None and subject['piece_id'] is None, 'Variant scope needs only its variant identity')
    elif subject['scope'] == 'lot':
        check(subject['lot_id'] is not None and subject['piece_id'] is None, 'Lot scope needs a lot identity, not a piece identity')
    elif subject['scope'] == 'piece':
        check(subject['piece_id'] is not None,'Piece scope needs a piece identity')
    components = indexed(data['components'],'component_id')
    check(sum(c['role']=='primary' for c in components.values())==1,'Exactly one primary component is required')
    primary = next(c for c in components.values() if c['role']=='primary')
    standard_primary = {'kurta_set':'kurta','lehenga_set':'lehenga'}
    if data['catalogue_kind'] not in ('outfit_set','unknown'):
        expected = standard_primary.get(data['catalogue_kind'],data['catalogue_kind'])
        check(primary['category']==expected,'Catalogue kind and primary component category disagree')
    regions = {}
    for c in components.values():
        for r in c['region_slots']:
            check(r['region_id'] not in regions,'Region IDs must be unique across the profile')
            check(r['kind'] in REGISTRY['category_regions'][c['category']], 'Region is not part of this category template')
            regions[r['region_id']] = (c['component_id'],r['kind'])
    def check_target(t: dict, attr: dict | None = None, applicable=True) -> None:
        check(t['component_id'] in components,'Unknown component reference')
        if t['region_id'] is not None:
            check(t['region_id'] in regions and regions[t['region_id']][0]==t['component_id'],'Unknown region or cross-component region reference')
        if attr is not None and applicable:
            check(components[t['component_id']]['category'] in attr['categories'],'Attribute is not applicable to this component category')
            allowed = attr['region_kinds']
            if allowed is not None:
                if allowed:
                    check(t['region_id'] is not None and regions[t['region_id']][1] in allowed, 'Attribute needs an appropriate target region')
                else:
                    check(t['region_id'] is None,'Attribute is component-level only')
    assets = indexed(data['assets'],'asset_id')
    for a in assets.values():
        check(set(a['component_ids']) <= components.keys(),'Asset refers to an unknown component')
    evidence = indexed(data['evidence'],'evidence_id')
    for e in evidence.values():
        if 'asset_id' in e and e['asset_id'] is not None:
            check(e['asset_id'] in assets,'Evidence refers to an unknown asset')
        if e['kind'] in ('image_region','document_text'):
            check_box(e['bbox'])
            ak = assets[e['asset_id']]['kind']
            check((ak=='document' and e['page_number'] is not None) or (ak=='image' and e['page_number'] is None),'Document evidence needs a page; image evidence does not')
    runs = indexed(data['analysis_runs'],'run_id')
    for r in runs.values():
        check(set(r['asset_ids']) <= assets.keys(),'Run input contains an unknown asset')
    observations = indexed(data['observations'],'observation_id')
    for o in observations.values():
        attr=ATTRS[o['attribute_key']]
        check_target(o['target'],attr,o['availability']!='not_applicable')
        check(set(o['evidence_ids']) <= evidence.keys(),'Observation has an unknown evidence reference')
        ev=[evidence[x] for x in o['evidence_ids']]
        if o['producer']['kind']=='model':
            check(o['run_id'] in runs,'Model observation must link to a real analysis run')
            check(runs[o['run_id']]['status'] not in ('queued','cancelled'),'Run state cannot have new model observations')
            for e in ev:
                if e.get('asset_id') is not None:
                    check(e['asset_id'] in runs[o['run_id']]['asset_ids'],'Model evidence is outside its input asset allowlist')
        else:
            check(o['run_id'] is None,'Non-model observations must not claim a model run')
        if o['basis']=='visual_inference':
            check(o['producer']['kind']=='model','Visual inference requires a model producer')
        if o['basis'] in ('measured','staff_observed','merchandiser_tagged'):
            check(o['producer']['kind']=='user','Physical inspection, measurement and merchandising require a recorded human producer')
        if o['producer']['kind']!='model':
            check(o['confidence_band'] is None,'Model confidence is not a human-review badge')
        if o['availability']=='value':
            if o['basis']=='visual_inference':
                check(any(e['kind']=='image_region' for e in ev),'Visual inference needs image evidence')
            if o['basis'] in ('supplier_declared','manufacturer_declared','label_declared'):
                check(any(e['kind'] in ('document_text','record_field','staff_note') for e in ev),'Declaration requires quoted text, a record, or a recorded declaration note')
            if o['basis']=='measured':
                check(any(e['kind']=='measurement' for e in ev),'Measured value needs a measurement record')
            if o['basis'] in ('staff_observed','merchandiser_tagged'):
                check(any(e['kind']=='staff_note' for e in ev),'Staff judgement needs an attributed note')
            if o['basis']=='legacy_imported':
                check(any(e['kind']=='record_field' for e in ev),'Legacy value needs its source record')
            v=o['value']
            if attr['value_type']=='composition':
                fs=[p['fibre'] for p in v['constituents']]
                check(len(set(fs))==len(fs),'Duplicate fibre constituent')
                total=sum((Decimal(str(p['percentage'])) for p in v['constituents'] if p['percentage'] is not None),Decimal('0'))
                check(total<=100,'Fibre percentages exceed 100')
                if v['percentages_complete']:
                    check(all(p['percentage'] is not None for p in v['constituents']) and abs(total-100)<=Decimal('0.01'),'Complete percentages must total 100, within 0.01 percentage points')
            if o['attribute_key']=='pattern.family':
                check(not ('solid' in v and len(v)>1),'Solid cannot simultaneously assert another visible pattern on the same target')
            if o['attribute_key']=='work.appearance':
                check(not ('plain_surface' in v and len(v)>1),'Plain surface cannot simultaneously assert another decorative treatment on the same target')
            if (isinstance(v,list) and 'other' in v) or v=='other':
                check(o['raw_text'] is not None,'Other needs raw text for vocabulary review')
        if o['availability']=='not_visible':
            check(any(e['kind']=='image_region' for e in ev),'Not visible must refer to the inspected view(s)')
        if o['supersedes_observation_id'] is not None:
            prior=observations.get(o['supersedes_observation_id'])
            check(prior is not None and prior['observation_id']!=o['observation_id'],'Invalid superseded observation')
            check(target_key(prior['target'],prior['attribute_key'])==target_key(o['target'],o['attribute_key']),'Cannot supersede another attribute or target')
            check(prior['created_at']<=o['created_at'],'Superseded observation must not be newer')
    # Catch longer reference cycles, not merely self references.
    for o in observations.values():
        seen=set(); current=o
        while current['supersedes_observation_id'] is not None:
            check(current['observation_id'] not in seen,'Cyclic supersedes chain')
            seen.add(current['observation_id']);current=observations[current['supersedes_observation_id']]
    indexed(data['review_events'],'decision_id')
    seq=[e['sequence'] for e in data['review_events']]
    check(seq==sorted(seq) and len(seq)==len(set(seq)),'Review event sequence must be strictly increasing')
    accepted={}
    for d in data['review_events']:
        check_target(d['target'])
        k=target_key(d['target'],d['attribute_key'])
        if d['action']=='clear':
            check(d['observation_id'] is None,'Clear should not specify a candidate')
            accepted.pop(k,None)
        else:
            o=observations.get(d['observation_id'])
            check(o is not None and target_key(o['target'],o['attribute_key'])==k,'Review target does not match the referenced observation')
            check(d['at']>=o['created_at'],'Review cannot predate its observation')
            if d['action']=='accept':accepted[k]=o['observation_id']
            else:check(accepted.get(k)!=o['observation_id'],'Clear or replace a selected value before rejecting it')

def validate_visual(data: dict, allowed_asset_ids: set[str] | None = None) -> None:
    validate_shape(data,'visual-proposal.schema.json')
    ev=indexed(data['evidence'],'evidence_id')
    for e in ev.values():
        check_box(e['bbox'])
        if allowed_asset_ids is not None:
            check(e['asset_id'] in allowed_asset_ids,'Visual proposal refers to an asset outside this run')
    if data['category_suggestion']:
        check(set(data['category_suggestion']['evidence_ids'])<=ev.keys(),'Unknown category evidence')
    seen=set()
    for o in data['observations']:
        check(set(o['evidence_ids'])<=ev.keys(),'Unknown visual evidence')
        if o['availability']=='not_visible':check(bool(o['evidence_ids']),'Not visible needs evidence')
        k=target_key(o['target'],o['attribute_key'])
        check(k not in seen,'One current visual proposal per target/attribute; surface uncertainty instead of competing answers in one response')
        seen.add(k)
    # The authenticated adapter must also validate target IDs, category applicability,
    # page ranges and run versions against its trusted input, and assign producer metadata.

def validate_capture(data: dict) -> None:
    validate_shape(data,'capture-asset.schema.json')
    indexed(data['derivatives'],'derivative_id')
    for d in data['derivatives']:
        check(d['file']['storage_key']!=data['original']['storage_key'],'Derivative cannot overwrite original storage object')
        m=d['map_to_oriented_source']
        if m['kind']=='homography':
            check(m['matrix3x3'] is not None and len(m['matrix3x3'])==9 and m['map_storage_key'] is None,'Homography needs 9 coefficients and no dense map')
            a,b,c,e,f,g,h,i,j=m['matrix3x3']
            determinant=a*(f*j-g*i)-b*(e*j-g*h)+c*(e*i-f*h)
            check(abs(determinant)>1e-12,'Homography must be invertible')
        elif m['kind']=='dense_map':
            check(m['map_storage_key'] is not None and m['matrix3x3'] is None,'Dense mapping needs a map asset')
        else:check(m['matrix3x3'] is None and m['map_storage_key'] is None,'Identity/unavailable mapping cannot supply a conflicting map')
        if m['source_page_number'] is not None:
            check(data['original_page_count'] is not None and m['source_page_number']<=data['original_page_count'],'Mapping references an invalid page')
        if data['mode']=='product':
            check(not set(d['operations']) & {'conservative_contrast','perspective','nonlinear_dewarp'},'Paper-specific enhancement/warping is not allowed on a product derivative in v1')
        if 'nonlinear_dewarp' in d['operations']:
            check(m['kind'] in ('dense_map','unavailable'),'Nonlinear dewarp cannot claim a homography-only evidence mapping')
    for f in data['quality_findings']:check_box(f['bbox'])

def main() -> int:
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('kind',choices=['profile','visual','capture'])
    p.add_argument('file',type=Path)
    args=p.parse_args()
    try:
        data=json.loads(args.file.read_text(encoding='utf-8'))
        {'profile':validate_profile,'visual':validate_visual,'capture':validate_capture}[args.kind](data)
    except (OSError,json.JSONDecodeError,ContractError) as e:
        print(f'INVALID: {e}')
        return 1
    print('VALID (offline reference checks only)')
    return 0

if __name__=='__main__':raise SystemExit(main())
