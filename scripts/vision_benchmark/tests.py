import json
import tempfile
import subprocess
import unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
from PIL import Image
from . import core
from .prepare import cluster
from .train import choose_threshold,abstain,metrics
from .qwen import prompt,normalize,POLICY
from .text_sensitivity import occlude

class BenchmarkTests(unittest.TestCase):
    def row(self,id,hash,label='striped'):
        return {'source_image_id':id,'sha256':id,'pixel_sha256':id,'phash':hash,'label_task':'pattern','normalized_label':label,'eligible_for_visual_benchmark':True,'notes':None}
    def test_group_before_split(self):
        rows=[self.row('a','0000000000000001'),self.row('b','0000000000000003'),self.row('c','ffffffffffffffff')];cluster(rows)
        self.assertEqual(rows[0]['split_group_id'],rows[1]['split_group_id']);self.assertEqual(rows[0]['split'],rows[1]['split'])
        again=[self.row('c','ffffffffffffffff'),self.row('a','0000000000000001'),self.row('b','0000000000000003')];cluster(again)
        self.assertEqual({r['source_image_id']:r['split'] for r in rows},{r['source_image_id']:r['split'] for r in again})
    def test_conflicting_duplicates_quarantined(self):
        rows=[self.row('a','0000000000000001'),self.row('b','0000000000000001','plaid')];cluster(rows);self.assertFalse(any(r['eligible_for_visual_benchmark'] for r in rows))
    def test_deterministic_split(self):self.assertEqual(core.split_for('same'),core.split_for('same'))
    def test_no_holdout_threshold(self):
        with self.assertRaises(ValueError):choose_threshold(np.array(['a']),np.array([[.9,.1]]),np.array(['a','b']),split='holdout')
    def test_unknown(self):self.assertEqual(abstain(np.array([[.51,.49]]),np.array(['a','b']),.9)[0],'UNKNOWN')
    def test_threshold_validation_only(self):
        y=np.array(['a']*8);p=np.array([[.9,.1]]*8);self.assertEqual(choose_threshold(y,p,np.array(['a','b']))['tuned_on'],'validation')
    def test_unmappable_not_nearest(self):
        self.assertEqual(normalize('paisley','pattern'),'UNMAPPABLE');self.assertEqual(normalize('plaid','pattern'),'plaid');self.assertEqual(normalize('checked','pattern'),'checked');self.assertEqual(normalize('unknown','pattern'),'UNKNOWN')
    def test_no_context_prompt(self):
        self.assertNotIn('product_title',prompt('pattern'));self.assertNotIn('source_image_id',prompt('category'));self.assertIn(POLICY,prompt('pattern'))
    def test_no_ocr_or_queue(self):
        for name in ('qwen.py','embed.py','evaluate.py','text_sensitivity.py'):
            code=Path(__file__).with_name(name).read_text()
            for forbidden in ('pytesseract','easyocr','ocr-service','enqueueGarment','captureDB','saveProfile'):self.assertNotIn(forbidden,code)
        code=(core.ROOT/'scripts/vision-benchmark-pipeline.ts').read_text();self.assertNotIn('enqueue',code);self.assertNotIn('captureDB',code)
    def test_sources_write_protected(self):
        with self.assertRaises(ValueError):core.write_json(core.ROOT/'datasets/real/mutation.json',{})
        with self.assertRaises(ValueError):core.run_folder('../../production')
    def test_rights_no_production(self):self.assertEqual(core.production_export([{'rights_status':'research_only','production_training_allowed':True}]),[])
    def test_corrupt_and_documents(self):
        with self.assertRaises(Exception):core.inspect_bytes(b'%PDF not an image')
        self.assertNotIn('.pdf',core.IMAGE_EXT)
    def test_occlusion_original_unchanged(self):
        image=Image.new('RGB',(10,10),'red');before=image.tobytes();new=occlude(image,[[0,0,.5,.5]])
        self.assertEqual(before,image.tobytes());self.assertNotEqual(before,new.tobytes());self.assertEqual(new.getpixel((1,1)),(128,128,128))
    def test_manifest_parser(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(core,'ROOT',Path(directory)):
            p=Path(directory)/'datasets/manifests';p.mkdir(parents=True)
            (p/'test-v0.jsonl').write_text('{}\n')
            with self.assertRaises(ValueError):core.manifest('test')
    def test_filename_never_pixels(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(core,'ROOT',Path(directory)):
            p=Path(directory)/'datasets';p.mkdir();Image.new('RGB',(8,8),'blue').save(p/'SAREE.png');Image.new('RGB',(8,8),'blue').save(p/'BLOUSE.png')
            a=core.model_pixels({'path':'datasets/SAREE.png','normalized_label':'saree','product_title':'saree'});b=core.model_pixels({'path':'datasets/BLOUSE.png','normalized_label':'blouse','product_title':'blouse'})
            self.assertEqual(a.tobytes(),b.tobytes())
    def test_sampling_not_split_correlated(self):
        rows=[{'normalized_label':'a','split_group_id':str(i),'source_image_id':str(i),'split':core.split_for(str(i))} for i in range(1000)]
        self.assertEqual({r['split'] for r in core.select(rows,100)},{'train','validation','holdout'})
    def test_absence_is_not_accuracy(self):self.assertEqual(metrics([],[],['a'])['status'],'NOT_EVALUATED')
    def test_pipeline_failure_is_isolated(self):
        # The Node runner explicitly confines outputs to ROOT/benchmarks even
        # when the Python unit suite uses a private temporary OUT directory.
        cache=core.ROOT/'benchmarks/cache';cache.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=cache) as directory:
            root=Path(directory);image=root/'input.png';image.write_bytes(b'not an image');before=image.read_bytes()
            request=root/'request.json';request.write_text(json.dumps([{'id':'invalid-image','input':str(image),'output':str(root/'result'),'qwen':False}]))
            run=subprocess.run(['node','--import','tsx','scripts/vision-benchmark-pipeline.ts',str(request)],cwd=core.ROOT,capture_output=True,timeout=30)
            self.assertEqual(run.returncode,0,run.stderr.decode());trace=json.loads((root/'result/trace.json').read_text())
            self.assertIn('PIPELINE_FAILURE',trace['failures']);self.assertIs(trace['production'],False);self.assertEqual(before,image.read_bytes())

if __name__=='__main__':unittest.main()
