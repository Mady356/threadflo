import copy
import json
from pathlib import Path
import sys
import pytest
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from validate_contract import (ContractError, validate_profile, validate_visual,
                               validate_capture, accepted_projection, validate_shape)

def load(name):return json.loads((ROOT/'examples'/name).read_text())
def saree():return load('saree.partial-profile.json')
def fail_profile(d):
    with pytest.raises(ContractError):validate_profile(d)

@pytest.mark.parametrize('name',['saree.partial-profile.json','saree.reanalysis-conflict.json','kurta-set.component-profile.json','basic.no-photos.json'])
def test_profiles(name):validate_profile(load(name))
def test_visual_fixture():validate_visual(load('visual.raw-proposal.json'),{'overview','border_photo'})
def test_capture_fixture():validate_capture(load('invoice.capture-asset.json'))
def test_raw_model_cannot_accept():
 d=load('visual.raw-proposal.json');d['review_events']=[]
 with pytest.raises(ContractError):validate_visual(d)
def test_raw_model_cannot_claim_fibre():
 d=load('visual.raw-proposal.json');d['observations'][0]['attribute_key']='materials.fibre_composition'
 d['observations'][0]['value']={'constituents':[{'fibre':'silk','percentage':100}],'percentages_complete':True}
 with pytest.raises(ContractError):validate_visual(d)
def test_raw_model_cannot_decide_package():
 d=load('visual.raw-proposal.json');d['observations'][0]['attribute_key']='package.relationship';d['observations'][0]['value']='included'
 with pytest.raises(ContractError):validate_visual(d)
def test_asset_allowlist():
 with pytest.raises(ContractError):validate_visual(load('visual.raw-proposal.json'),{'border_photo'})
def test_declared_remains_declared_after_acceptance():
 d=saree();p=accepted_projection(d)
 assert p[('saree',None,'materials.fibre_composition')]['basis']=='supplier_declared'
def test_later_ai_does_not_overwrite():
 d=load('saree.reanalysis-conflict.json');validate_profile(d)
 assert accepted_projection(d)[('saree','body','colour.primary')]['value']=='maroon'
def test_acceptance_can_change_explicitly():
 d=load('saree.reanalysis-conflict.json');o=d['observations'][-1]
 d['review_events'].append({'decision_id':'d3','sequence':3,'action':'accept','target':o['target'],'attribute_key':o['attribute_key'],'observation_id':o['observation_id'],'actor_user_id':'fixture_owner','at':'2026-09-29T11:05:00Z'})
 validate_profile(d)
 assert accepted_projection(d)[('saree','body','colour.primary')]['value']=='red'
def test_saree_has_no_neckline():
 d=saree();d['components'][0]['region_slots'].append({'region_id':'neck','kind':'neckline','label':'Impossible template region'})
 fail_profile(d)
def test_unknown_is_not_solid():
 d=saree();o=d['observations'][7];assert o['availability']=='not_visible' and o['value'] is None
 o['value']=['solid'];fail_profile(d)
def test_known_requires_value():
 d=saree();d['observations'][0]['value']=None;fail_profile(d)
def test_empty_list_not_unknown():
 d=saree();d['observations'][1]['value']=[];fail_profile(d)
def test_whole_source_not_fake_box():
 d=saree();d['evidence'][0]['bbox']=None;validate_profile(d)
def test_box_exceeds_image():
 d=saree();d['evidence'][1]['bbox']['x']=.8;fail_profile(d)
def test_fibre_not_100_by_default():
 d=saree();f=d['observations'][8]['value'];assert f['constituents'][0]['percentage'] is None
 f['percentages_complete']=True;fail_profile(d)
def test_percentage_sum():
 d=saree();d['observations'][8]['value']={'constituents':[{'fibre':'silk','percentage':80},{'fibre':'cotton','percentage':40}],'percentages_complete':True};fail_profile(d)
def test_composition_visual_basis_forbidden():
 d=saree();d['observations'][8]['basis']='visual_inference';fail_profile(d)
def test_unknown_evidence():
 d=saree();d['observations'][0]['evidence_ids']=['not_here'];fail_profile(d)
def test_wrong_target_review():
 d=saree();d['review_events'][0]['target']['region_id']='pallu';fail_profile(d)
def test_rejected_new_candidate_keeps_current():
 d=load('saree.reanalysis-conflict.json');o=d['observations'][-1]
 d['review_events'].append({'decision_id':'d3','sequence':3,'action':'reject','target':o['target'],'attribute_key':o['attribute_key'],'observation_id':o['observation_id'],'actor_user_id':'fixture_owner','at':'2026-09-29T11:05:00Z'})
 validate_profile(d)
 assert accepted_projection(d)[('saree','body','colour.primary')]['value']=='maroon'
def test_original_not_overwritten():
 d=load('invoice.capture-asset.json');d['derivatives'][0]['file']['storage_key']=d['original']['storage_key']
 with pytest.raises(ContractError):validate_capture(d)
def test_product_not_document_enhancement():
 d=load('invoice.capture-asset.json');d['mode']='product'
 with pytest.raises(ContractError):validate_capture(d)
def test_nonlinear_not_homography():
 d=load('invoice.capture-asset.json');d['derivatives'][0]['operations'].append('nonlinear_dewarp')
 with pytest.raises(ContractError):validate_capture(d)
def test_bad_homography():
 d=load('invoice.capture-asset.json');d['derivatives'][0]['map_to_oriented_source']['matrix3x3']=[0]*9
 with pytest.raises(ContractError):validate_capture(d)
def test_legacy_preserves_source():
 d=saree();o=d['observations'][0];o.update(basis='legacy_imported',producer={'kind':'import','actor_id':'migration'},run_id=None,confidence_band=None)
 fail_profile(d)
