import inspect
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
from .design_measurements import color_measurement,coherent_regions,masked_crop,motif_unknown
from .design_schema import validate_design,passport_suggestions,COLOR_TRUTH,VOCAB,DESIGN_FAILURES
from .design_benchmark import analyze,prepare
from .design_evaluate import score_image,verified_design,design_metrics
from .grounded_postprocess import encode_masks
from .core import OUT,write_json,write_rows,read_rows

class DesignTests(unittest.TestCase):
    def fixture(self):
        mask=np.ones((32,32),bool);poly=[[0,0],[1,0],[1,1],[0,1]]
        a={'width':32,'height':32,'surfaces':[{'surface_id':'s','segmentation':poly,'ground_color_label':'teal'}],'ignore_regions':[],'decorative_regions':[{'segmentation':poly}]}
        encoded={'runs':[[y,0,31] for y in range(32)],'valid':True,'score':1,'id':'0'}
        region={'region_id':'s:hybrid:1','mask':encoded}
        s={'surface_id':'s','mask':encoded,'colors':{'ground_family':'teal','accent_colors':[]},'motif':motif_unknown(),'regions':[region],
           'region_candidates':{source:[region] for source in ('color_texture','dino_patch','sam2_subregion','hybrid')}}
        return mask,a,{'surfaces':[s]}

    def test_pixels_and_geometry_only(self):
        self.assertEqual(list(inspect.signature(analyze).parameters),['image','upstream','head'])
        self.assertNotIn('category',inspect.signature(analyze).parameters)

    def test_surface_color_excludes_background(self):
        a=np.full((64,64,3),[250,20,20],np.uint8);a[16:48,16:48]=[0,100,110];mask=np.zeros((64,64),bool);mask[18:46,18:46]=1
        c=color_measurement(Image.fromarray(a),mask);self.assertEqual(c['ground_family'],'teal');self.assertIsNone(c['material_claim']);self.assertIsNone(c['human_catalog_label'])

    def test_dark_quality_abstains(self):
        c=color_measurement(Image.new('RGB',(32,32),'black'),np.ones((32,32),bool));self.assertEqual(c['quality'],'poor');self.assertEqual(c['ground_family'],'unknown')

    def test_masked_crop_neutral_outside(self):
        a=np.zeros((20,20),bool);a[2:18,2:18]=True;a[6:10,6:10]=False
        crop=masked_crop(Image.new('RGB',(20,20),'red'),a)
        self.assertEqual(crop.getpixel((5,5)),(128,128,128))

    def test_overlap_does_not_emit_empty_regions(self):
        p=np.ones((32,32),bool);r=np.zeros_like(p);r[:16]=1
        masks=coherent_regions([r,r,r],p)
        self.assertTrue(all(m.any() and not (m&~p).any() for m in masks))

    def test_roles_and_vocabulary_separate(self):
        self.assertNotIn('border',VOCAB['motif_family']);self.assertNotIn('repeated',VOCAB['motif_family']);self.assertIn('border_concentrated',VOCAB['arrangement'])
        self.assertNotIn('silk',VOCAB['motif_family']);self.assertNotIn('gold',VOCAB['ground_color_family'])

    def test_compound_truth_not_guessed(self):
        self.assertNotIn('burgundy_gold',COLOR_TRUTH);self.assertNotIn('red_yellow',COLOR_TRUTH)

    def test_no_invented_density_spacing(self):
        m=motif_unknown();self.assertEqual(m['density'],'unknown');self.assertIsNone(m['repeat_regularity'])

    def test_assistant_not_human(self):
        r={'reviewer_kind':'assistant','surfaces':[{'surface_id':'s','design_review':{'human_verified':True}}]}
        with self.assertRaises(ValueError):validate_design(r,{'source_image_id':'x'})
        self.assertEqual(verified_design(r['surfaces'][0],r),{})

    def test_region_requires_parent(self):
        r={'surfaces':[{'surface_id':'r','region_kind':'decoration','region_label':'edge_band'}]}
        with self.assertRaises(ValueError):validate_design(r,{'source_image_id':'x'})

    def test_partial_truth_no_precision(self):
        _,a,p=self.fixture();s=score_image(p,a,{})
        self.assertIsNone(s['partial_regions']['hybrid']['region_precision']);self.assertEqual(s['exhaustive_regions'],[])

    def test_exhaustive_parent_enables_precision_not_usefulness(self):
        _,a,p=self.fixture();review={'reviewer_kind':'human','surfaces':[{'surface_id':'s','design_review':{'human_verified':True,'coverage_exhaustive':True}},
           {'surface_id':'r','region_kind':'decoration','parent_surface_id':'s','segmentation':a['surfaces'][0]['segmentation']}]}
        scored=score_image(p,a,review);self.assertEqual(scored['exhaustive_regions'][0]['region_precision'],1);self.assertIsNone(scored['exhaustive_regions'][0]['useful_rate'])

    def test_unmatched_truth_counts_unknown(self):
        _,a,p=self.fixture();p['surfaces']=[];s=score_image(p,a,{})
        self.assertEqual(s['tasks'][0]['prediction'],'UNKNOWN')

    def test_reviewed_and_declared_precedence(self):
        _,_,p=self.fixture();s=p['surfaces'][0]
        result=passport_suggestions(s,{'colors':'peacock green'},{'colors':'blue','pattern':'declared pattern'})
        self.assertEqual(result['values']['colors']['value'],'peacock green');self.assertEqual(result['values']['pattern']['source'],'trusted_declared');self.assertEqual(result['raw_visual_candidate']['colors'],'teal')

    def test_historical_run_refused(self):
        with self.assertRaises(ValueError):prepare('v2-grounded-surfaces')

    def test_failure_taxonomy_preserved(self):
        self.assertIn('SURFACE_MISSED',DESIGN_FAILURES);self.assertIn('GROUND_ACCENT_CONFUSED',DESIGN_FAILURES)

    def test_confusion_keeps_predicted_only_classes(self):
        m=design_metrics(['teal'],['cream'],['teal']);self.assertEqual(sum(map(sum,m['confusion_matrix'])),1);self.assertIn('cream',m['confusion_labels'])

    def test_no_production_or_ocr_import(self):
        source=inspect.getsource(analyze)
        for forbidden in ('pytesseract','easyocr','supabase','product_title','original_label','source_file'):self.assertNotIn(forbidden,source)

    def test_exhaustive_requires_separate_confirmation(self):
        r={'reviewer_kind':'human','surfaces':[{'surface_id':'s','design_review':{'coverage_exhaustive':True}}]}
        with self.assertRaises(ValueError):validate_design(r,{'source_image_id':'x'})

    def test_local_review_persists_design_and_history_without_production_rights(self):
        from . import review_real_assets as server
        (OUT/'results').mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='synthetic-design-test-',dir=OUT/'results') as temp:
            folder=Path(temp);id='b'*24
            write_json(folder/'design-protocol.json',{'version':'synthetic-test'})
            write_rows(folder/'pdf-candidates.jsonl',[{'source_image_id':id,'sha256':'a'*64,'width':32,'height':32,'rights_status':'unknown','production_training_allowed':False}])
            review={'source_image_id':id,'reviewer':'Synthetic test fixture','reviewer_kind':'human','product_photo':'PRODUCT_PHOTO','eligibility':'VISUAL_BENCHMARK_ELIGIBLE','failure_tags':['GROUND_COLOR_WRONG'],
              'surfaces':[{'surface_id':'s','segmentation':[[0,0],[1,0],[1,1]],'design_review':{'ground_color_family':'teal','human_verified':True}}]}
            with patch.object(server,'run_folder',return_value=folder):server.save_review('v3-synthetic-test',review)
            stored=read_rows(folder/'asset-reviews.jsonl')[0];self.assertEqual(stored['surfaces'][0]['design_review']['ground_color_family'],'teal')
            self.assertEqual(len(read_rows(folder/'asset-review-history.jsonl')),1)
            self.assertFalse(read_rows(folder/'surface-annotations.jsonl')[0]['production_training_allowed'])

if __name__=='__main__':unittest.main()
