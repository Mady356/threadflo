import unittest
from unittest.mock import patch
import numpy as np
from PIL import Image
from .candidates.base import CandidateCapabilities,Experiment,cache_key,run_candidate
from .bakeoff_metrics import foreground,instances,require_human_benchmark,select_prompt
from .bakeoff_queue import sample,prepare
from .review_real_assets import validate_asset_review
from .score_real import decode_mask,ground_truth,regions_for,union,summary_values

class BakeoffTests(unittest.TestCase):
    def test_cache_versions(self):
        image=Image.new('RGB',(8,8));a=Experiment('x','v1','abc',prompts=('fabric',))
        b=Experiment('x','v1','abc',prompts=('textile',))
        self.assertNotEqual(cache_key(image,a),cache_key(image,b))
        self.assertNotEqual(cache_key(image,a),cache_key(image,Experiment('x','v2','abc')))
        with self.assertRaises(ValueError):Experiment('x','v1','abc',prompts=('seller saree',))
        with self.assertRaises(ValueError):cache_key(image,a,[(0,0,1,1)])

    def test_pixels_only_and_failure(self):
        class Model:
            capabilities=CandidateCapabilities()
            def predict(self,image,experiment,exemplar_boxes):
                assert not image.info
                raise ImportError('isolated environment absent')
        im=Image.new('RGB',(8,8));im.info['label']='secret'
        result=run_candidate(Model(),im,Experiment('x','v1','abc'))
        self.assertEqual(result['status'],'NOT_EVALUATED')
        self.assertNotIn('secret',str(result))
        class Broken(Model):
            def predict(self,*args):raise RuntimeError('failed')
        self.assertEqual(run_candidate(Broken(),im,Experiment('x','v1','abc'))['status'],'INFERENCE_FAILURE')

    def test_foreground_and_instances(self):
        truth=np.array([[1,1],[0,0]],bool);pred=np.ones((2,2),bool)
        result=foreground(pred,truth,background=~truth)
        self.assertEqual(result['iou'],.5);self.assertEqual(result['background_leakage_ratio'],.5)
        self.assertIsNone(result['person_leakage_ratio'])
        self.assertEqual(instances([truth],[truth],pred)['surface_recall'],1)

    def test_threshold_matching_preserves_valid_edge(self):
        first=np.zeros((1,100),bool);first[0,:51]=True
        second=~first;fragment=np.zeros_like(first);fragment[0,:25]=True
        result=instances([np.ones_like(first),fragment],[first,second],np.ones_like(first))
        self.assertEqual(result['matches'],[(0,0,.51)])
        self.assertEqual(result['surface_recall'],.5)

    def test_matching_uses_iou_to_break_equal_cardinality(self):
        first=np.array([[1,1,0,0]],bool);second=~first
        self.assertEqual(instances([second,first],[first,second],np.ones_like(first))['matches'],[(0,1,1.),(1,0,1.)])
        self.assertEqual(instances([],[],np.ones_like(first))['matches'],[])

    def test_human_gate_duplicates(self):
        a={'image_sha256':'x','annotation_complete':True,'surfaces':[{'review_status':'human_verified'}]}
        with self.assertRaises(ValueError):require_human_benchmark([a]*30)
        self.assertEqual(len(require_human_benchmark([a],minimum=1)),1)
        a['surfaces'][0]['review_status']='assistant_draft'
        with self.assertRaises(ValueError):require_human_benchmark([a],minimum=1)

    def test_holdout_and_assisted_not_tuned(self):
        r={'partition':'holdout','interaction':'automatic','prompt_version':'a','image_sha256':'x','iou':1}
        with self.assertRaises(ValueError):select_prompt([r])
        r['partition']='development';r['interaction']='exemplar_assisted'
        with self.assertRaises(ValueError):select_prompt([r])
        r['interaction']='automatic'
        self.assertEqual(select_prompt([r]),'a')
        with self.assertRaises(ValueError):select_prompt([r,r])

    def test_deterministic_unique_sampling(self):
        rows=[{'source_image_id':str(i),'split_group_id':str(i//2),'source_page':i+1,'width':30,'height':30} for i in range(20)]
        with patch('scripts.vision_benchmark.bakeoff_queue.model_pixels',return_value=Image.new('RGB',(30,30))):
            a=sample(rows,set(),8);b=sample(list(reversed(rows)),set(),8)
        self.assertEqual(a,b);self.assertEqual(len({r['split_group_id'] for r in a}),8)
        for run in ('v0-first','v0-real-pdf'):
            with self.assertRaises(ValueError):prepare(run)

    def test_annotation_validation(self):
        r={'source_image_id':'x','reviewer':'test','reviewer_kind':'human','product_photo':'PRODUCT_PHOTO',
           'eligibility':'VISUAL_BENCHMARK_ELIGIBLE','annotation_complete':True,'surfaces':[]}
        with self.assertRaises(ValueError):validate_asset_review(r,{'source_image_id':'x'})

        r['surfaces']=[{'surface_id':'one','region_kind':'textile','segmentation':[[0,0],[1,0],[1,1]]}]
        validate_asset_review(r,{'source_image_id':'x'})
        r['surfaces'][0]['region_kind']='ignore';r['surfaces'][0]['region_label']='seller category'
        with self.assertRaises(ValueError):validate_asset_review(r,{'source_image_id':'x'})

    def test_run_length_masks_are_inclusive_and_bounded(self):
        r={'mask':{'encoding':'row_runs','width':4,'height':3,'runs':[[1,1,3]]}}
        mask=decode_mask(r,(4,3))
        self.assertEqual(int(mask.sum()),3);self.assertTrue(mask[1,3])
        with self.assertRaises(ValueError):decode_mask(r,(3,4))
        r['mask']['runs']=[[1,0,4]]
        with self.assertRaises(ValueError):decode_mask(r,(4,3))
        with self.assertRaises(ValueError):decode_mask({'bboxOriginal':{}},(4,3))

    def test_text_ignored_but_person_is_negative(self):
        poly=lambda x1,y1,x2,y2:[[x1,y1],[x2,y1],[x2,y2],[x1,y2]]
        annotation={'width':10,'height':10,'surfaces':[{'segmentation':poly(0,0,1,1)}],
          'ignore_regions':[{'region_label':'text_overlay','segmentation':poly(0,0,.2,.2)},
                            {'region_label':'person','segmentation':poly(.8,.8,1,1)}]}
        truth,decor,ignore,neg=ground_truth(annotation)
        self.assertFalse(truth[0][0,0]);self.assertTrue(ignore[0,0])
        self.assertFalse(truth[0][9,9]);self.assertFalse(ignore[9,9]);self.assertTrue(neg['person'][9,9])
        m=foreground(np.ones((10,10),bool),union(truth,(10,10)),ignore,person=neg['person'])
        self.assertGreater(m['person_leakage_ratio'],0)

    def test_sam_decorative_masks_not_foreground_proposals(self):
        region=lambda id,kind,parent,model:{'id':id,'kind':kind,'parentId':parent,'model':{'id':model}}
        result={'regions':[region('s','surface',None,'cv'),region('d','decorative_region','s','cv'),
                           region('sm','surface_patch','s','sam2'),region('dm','surface_patch','d','sam2')]}
        self.assertEqual([r['id'] for r in regions_for(result,'sam2_surface_prompt_proposals')],['sm'])
        self.assertEqual([r['id'] for r in regions_for(result,'current_threadflo_surfaces')],['s'])
        self.assertEqual(summary_values([{'x':None},{'x':.5}],'x'),{'n':1,'mean':.5})

if __name__=='__main__':unittest.main()
