import unittest
import numpy as np
from PIL import Image,ImageDraw
from .motif_quality import quality,select_candidate


class QualityTests(unittest.TestCase):
    def fixture(self):
        image=Image.new('RGB',(180,70),'#303030');draw=ImageDraw.Draw(image)
        for x in (10,65,120):draw.ellipse((x+8,18,x+26,36),fill='white')
        boxes=[[x,10,x+36,46] for x in (10,65,120)]
        return image,np.ones((70,180),bool),np.zeros((70,180),bool),boxes

    def test_complete_observed_units_pass(self):
        image,parent,excluded,boxes=self.fixture()
        q=quality(image,boxes[0],parent,excluded,[{'bbox':b,'score':1.} for b in boxes])
        self.assertEqual(q['status'],'SEARCHABLE_UNVERIFIED_CANDIDATE');self.assertEqual(q['independent_other_repeat_count'],2)
        self.assertEqual(q['boundary_completeness'],'UNVERIFIED')
        import json
        json.dumps(q,allow_nan=False)

    def test_self_and_duplicate_sightings_do_not_establish_repetition(self):
        image,parent,excluded,boxes=self.fixture()
        q=quality(image,boxes[0],parent,excluded,[{'bbox':boxes[0],'score':1.}]*12)
        self.assertIn('INSUFFICIENT_INDEPENDENT_REPEAT_SUPPORT',q['reasons'])

    def test_tiny_crop_abstains_even_with_many_repeats(self):
        image,parent,excluded,boxes=self.fixture()
        q=quality(image,[18,18,30,30],parent,excluded,[{'bbox':b,'score':1.} for b in boxes])
        self.assertIn('INSUFFICIENT_NATIVE_DETAIL',q['reasons'])

    def test_excluded_or_outside_parent_never_passes(self):
        image,parent,excluded,boxes=self.fixture();excluded[10,10]=True
        self.assertIn('MARKED_IGNORE_REGION_INCLUDED',quality(image,boxes[0],parent,excluded,[])['reasons'])
        parent[:]=False
        self.assertIn('PARENT_BOUNDARY_CONTAMINATION',quality(image,boxes[0],parent,excluded,[])['reasons'])

    def test_selector_does_not_reward_shrinking_or_method_name(self):
        q={'status':'SEARCHABLE_UNVERIFIED_CANDIDATE','independent_other_repeat_count':3,'salient_border_fraction':0.,'native_width':40,'native_height':40}
        a={'id':'original','quality':q};b={'id':'sam_refined','quality':{**q,'native_width':24}}
        self.assertIs(select_candidate([a,b]),a)
        self.assertIsNone(select_candidate([]))
