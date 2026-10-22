"""Small deterministic tests; no model downloads or production writes."""
import inspect
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
from .core import ROOT
from .candidates.grounded import PROMPTS,filter_boxes,sam_prompts,dedup_masks,GroundedSAM2
from .candidates.base import Experiment,cache_key
from .candidates.surface_rules import group_masks,internal_regions,features_for,pairwise
from .grounded_surfaces import choose_prompt,score_masks,prepare
from .grounded_postprocess import decoration_metrics,grouping_metrics,candidate_outputs

class GroundedTests(unittest.TestCase):
    def test_fixed_prompt_matrix(self):
        self.assertEqual(list(PROMPTS),list('ABCDEFG'))
        self.assertEqual(PROMPTS['E'],('fabric','textile'))
        self.assertEqual(PROMPTS['G'],('piece of fabric',))

    def test_pixels_only_contract(self):
        self.assertEqual(list(inspect.signature(GroundedSAM2.predict).parameters),['self','image','prompt_id'])
        self.assertNotIn('annotation',inspect.signature(candidate_outputs).parameters)
        obj=GroundedSAM2.__new__(GroundedSAM2)
        with self.assertRaises(ValueError):obj.predict(Image.new('RGB',(10,10)),'seller title')

    def test_boxes_clamp_dedup_not_top_one(self):
        boxes=[{'box':[-1,-1,20,20],'score':.9},{'box':[0,0,20,20],'score':.8},
               {'box':[40,40,60,60],'score':.7},{'box':[9,9,9,10],'score':.5}]
        kept=filter_boxes(boxes,(100,100))
        self.assertEqual(len(kept),2);self.assertEqual(kept[0]['box'],[0,0,20,20])
        self.assertEqual(boxes[1]['rejection'],'DUPLICATE_BOX')

    def test_sam_box_coordinate_contract(self):
        p=sam_prompts([{'box':[10,20,50,90]}])[0]
        self.assertEqual(p['box'],{'x':10,'y':20,'width':40,'height':70})
        self.assertTrue(p['sam']);self.assertFalse(p['dino'])
        self.assertNotIn('label',p)

    def test_masks_dedup(self):
        masks=[{'id':'a','score':.7,'valid':True,'runs':[[0,0,3]]},
               {'id':'b','score':.9,'valid':True,'runs':[[0,0,3]]}]
        self.assertEqual([x['id'] for x in dedup_masks(masks,(4,4))],['b'])

    def records(self):
        return [{'image_id':id,'partition':'development','prompt_id':p,'status':'EVALUATED',
                 'foreground':{'iou':.8},'surface_discovery':{'surface_recall':.7,'surface_precision':.6,'merge_rate':0,'oversegmentation_rate':0}}
                 for p in PROMPTS for id in ('one','two')]

    def test_development_only_selection(self):
        r=self.records();r[0]['partition']='holdout'
        with self.assertRaises(ValueError):choose_prompt(r,['one','two'])

    def test_same_cohort_every_prompt(self):
        with self.assertRaises(ValueError):choose_prompt(self.records()[:-1],['one','two'])

    def test_failures_cannot_select_winner(self):
        r=self.records();r[0]['status']='INFERENCE_FAILURE'
        with self.assertRaises(ValueError):choose_prompt(r,['one','two'])

    def test_deterministic_tie_break(self):
        self.assertEqual(choose_prompt(self.records(),['one','two'])[0],'A')

    def test_historical_write_guard(self):
        for id in ('v0-first','v0-real-pdf','v1-pretrained-bakeoff'):
            with self.assertRaises(ValueError):prepare(id)

    def test_cache_model_prompt_version_and_pixels(self):
        image=Image.new('RGB',(4,4));a=Experiment('grounding','v1','sha',prompts=('fabric',))
        b=Experiment('grounding','v2','sha',prompts=('fabric',))
        c=Experiment('grounding','v1','sha',prompts=('textile',))
        self.assertEqual(len({cache_key(image,e) for e in (a,b,c)}),3)
        image.info['filename']='saree-floral.png'
        self.assertEqual(cache_key(image,a),cache_key(Image.new('RGB',(4,4)),a))

    def test_grouping_complete_link_deterministic(self):
        masks=[np.eye(3,dtype=bool) for _ in range(3)]
        pairs=[{'left':0,'right':1,'color_distance':10,'dino_cosine':.9,'texture_distance':0},
               {'left':0,'right':2,'color_distance':30,'dino_cosine':.9,'texture_distance':0},
               {'left':1,'right':2,'color_distance':10,'dino_cosine':.9,'texture_distance':0}]
        self.assertEqual(group_masks(masks,pairs,'color_only')[1],[[0,1],[2]])
        self.assertEqual(group_masks(masks,pairs,'color_only')[1],group_masks(masks,pairs,'color_only')[1])

    def annotation(self):
        return {'width':20,'height':20,'surfaces':[{'segmentation':[[0,0],[.4,0],[.4,1],[0,1]],'surface_group_id':None},
                                                 {'segmentation':[[.6,0],[1,0],[1,1],[.6,1]],'surface_group_id':None}],
                'ignore_regions':[],'decorative_regions':[{'segmentation':[[0,0],[.4,0],[.4,1],[0,1]]}]}

    def test_grouping_truth_not_inferred(self):
        a=self.annotation();self.assertEqual(grouping_metrics([],[],a)['status'],'NOT_ASSESSED')

    def test_explicit_grouping_truth(self):
        from .score_real import ground_truth
        a=self.annotation()
        for s in a['surfaces']:s['surface_group_id']='same'
        masks=ground_truth(a)[0]
        self.assertEqual(grouping_metrics(masks,[[0,1]],a)['f1'],1)
        self.assertEqual(grouping_metrics(masks,[[0],[1]],a)['recall'],0)

    def test_partial_decoration_precision_is_null(self):
        score=decoration_metrics([np.ones((20,20),bool)],self.annotation())
        self.assertIsNone(score['region_precision']);self.assertIsNone(score['pixel_precision'])
        self.assertIsNone(score['useful_region_rate'])

    def test_decorators_are_contained_children(self):
        image=Image.fromarray(np.random.default_rng(4).integers(0,255,(20,20,3),dtype=np.uint8))
        mask=np.zeros((20,20),bool);mask[3:17,3:17]=True
        result=internal_regions(image,[mask],np.zeros((32,32,384)),'color_texture')
        self.assertTrue(result)
        for r in result:
            self.assertEqual(r['kind'],'decorative_region');self.assertEqual(r['parent_surface'],0)
            self.assertFalse((r['mask']&~mask).any())

    def test_no_production_imports(self):
        for folder in ('lib','app','workers'):
            for path in (ROOT/folder).rglob('*'):
                if path.suffix in ('.ts','.tsx','.py'):
                    self.assertNotIn('vision_benchmark.candidates',path.read_text(errors='ignore'),str(path))

    def test_zero_proposals_scores_as_miss(self):
        score=score_masks([],self.annotation())
        self.assertEqual(score['foreground']['iou'],0);self.assertEqual(score['surface_discovery']['surface_recall'],0)

    def test_existing_candidate_interface(self):
        from unittest.mock import Mock
        from .candidates.grounded import REVISION
        from .candidates.grounding_dino_sam2 import GroundingDinoSAM2Candidate
        from .candidates.base import run_candidate
        engine=Mock();engine.identity={'checkpoint_sha256':'sha'}
        engine.predict.return_value={'kept':[]};engine.refine.return_value={'masks':[]}
        candidate=GroundingDinoSAM2Candidate(engine)
        experiment=candidate.experiment(('fabric',))
        image=Image.new('RGB',(4,4));image.info['seller']='secret title'
        output=run_candidate(candidate,image,experiment)
        self.assertEqual(output['status'],'EVALUATED')
        pixels,prompt=engine.predict.call_args.args
        self.assertEqual(pixels.info,{});self.assertEqual(prompt,'A')
        engine.predict.side_effect=RuntimeError('simulated model failure')
        self.assertEqual(run_candidate(candidate,image,experiment)['status'],'INFERENCE_FAILURE')

    def test_decoration_parent_ceiling(self):
        a=self.annotation();support=np.zeros((20,20),bool)
        score=decoration_metrics([],a,support)
        self.assertEqual(score['parent_positive_pixel_coverage'],0)
        self.assertEqual(score['region_recall_ceiling_from_parent'],0)

if __name__=='__main__':unittest.main()
