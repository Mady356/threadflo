import unittest
import numpy as np
from PIL import Image, ImageDraw
from .motif_v6 import expand, repeats, quality, deduplicate, comparison
from .fingerprint_features import descriptors


class MotifV6Tests(unittest.TestCase):
    def fixture(self):
        image=Image.new('RGB',(180,100),'#303030');draw=ImageDraw.Draw(image)
        for x in (20,75,130):
            draw.rectangle((x,25,x+19,44),fill='white')
            draw.rectangle((x+5,30,x+14,39),fill='black')
        return image,np.ones((100,180),bool),np.zeros((100,180),bool)

    def test_context_preserves_native_bounds(self):
        self.assertEqual(expand([0,0,10,10],(100,100)),[0,0,18,18])

    def test_observed_repeat_boxes(self):
        image,parent,excluded=self.fixture()
        found=repeats(image,[16,21,44,49],parent,excluded)
        self.assertGreaterEqual(len(found),3)
        self.assertTrue(all(0<=p['bbox'][0]<p['bbox'][2]<=180 for p in found))

    def test_plain_image_no_repeats(self):
        _,parent,excluded=self.fixture()
        self.assertEqual(repeats(Image.new('RGB',(180,100),'gray'),[10,10,30,30],parent,excluded),[])

    def test_excluded_region_never_matched(self):
        image,parent,excluded=self.fixture();excluded[:,:60]=True
        found=repeats(image,[71,21,99,49],parent,excluded)
        self.assertTrue(all(not excluded[p['bbox'][1]:p['bbox'][3],p['bbox'][0]:p['bbox'][2]].any() for p in found))

    def test_quality_not_dimensions_alone(self):
        image,parent,excluded=self.fixture()
        q=quality(image,[16,21,44,49],parent,excluded,1)
        self.assertIn('INSUFFICIENT_REPEAT_SUPPORT',q['reasons'])
        self.assertEqual(q['boundary_completeness'],'UNVERIFIED')

    def test_dedup_only_same_photo(self):
        rows=[{'id':str(i),'source_id':source,'bbox':[0,0,20,20],'occurrences':[1,2,3]} for i,source in enumerate(['a','a','b'])]
        kept,dups=deduplicate(rows)
        self.assertEqual(len(kept),2);self.assertEqual(len(dups),1)

    def test_palette_not_structure(self):
        image,_,_=self.fixture();d=descriptors(image)
        a={'descriptor':d,'lab_mean':[0,0,0]};b={'descriptor':d,'lab_mean':[90,90,90]}
        c=comparison(a,b)
        self.assertIsNone(c['combined_structure'])
        self.assertFalse(c['calibrated_probability'])


if __name__=='__main__':unittest.main()
