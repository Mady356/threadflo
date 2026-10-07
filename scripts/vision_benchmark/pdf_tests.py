"""Small generated PDF fixtures exercise installed Poppler without any source edits."""
import io
import json
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image,ImageDraw
from . import core
from .extract_real_pdfs import extract_pdf,bounded_size,photo_regions,sha_file
from .prepare import cluster
from .review_real_assets import validate_asset_review,save_review,refresh

def photo(size=(300,300)):
    rng=np.random.default_rng(7);pixels=rng.integers(30,220,(64,64,3),dtype=np.uint8)
    pixels[:,:32,0]=210;pixels[:,32:,1]=180
    return Image.fromarray(pixels).resize(size,Image.Resampling.NEAREST)

def fixture(path,images=(),text=False,jpeg=False,huge=False,reuse=False):
    """Minimal inert PDF; images = (PIL, x,y,w,h). No authoring dependency."""
    objects=[]
    def add(value):objects.append(value);return len(objects)
    add(b'<< /Type /Catalog /Pages 2 0 R >>');add(b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');add(b'')
    content=b'';resources=[];seen={}
    for i,(image,x,y,w,h) in enumerate(images):
        image=image.convert('RGB');buf=io.BytesIO()
        if jpeg:image.save(buf,format='JPEG');data=buf.getvalue();encoding=b'DCTDecode'
        else:data=zlib.compress(image.tobytes());encoding=b'FlateDecode'
        width=999999 if huge else image.width
        if reuse and data in seen:oid=seen[data]
        else:oid=add(f'<< /Type /XObject /Subtype /Image /Width {width} /Height {image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /'.encode()+encoding+f' /Length {len(data)} >>\nstream\n'.encode()+data+b'\nendstream');seen[data]=oid
        resources.append(f'/Im{i} {oid} 0 R');content+=f'q {w} 0 0 {h} {x} {y} cm /Im{i} Do Q\n'.encode()
    if text:
        for line in range(50 if text=='heavy' else 1):content+=f'BT /F1 10 Tf 20 {770-line*14} Td (SELLER CATEGORY SECRET PRICE 999 DOCUMENT WORDS ONLY) Tj ET\n'.encode()
    cid=add(f'<< /Length {len(content)} >>\nstream\n'.encode()+content+b'endstream')
    objects[2]=f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /XObject << {" ".join(resources)} >> /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents {cid} 0 R >>'.encode()
    data=b'%PDF-1.4\n';offsets=[0]
    for i,obj in enumerate(objects,1):offsets.append(len(data));data+=f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n'
    xref=len(data);data+=f'xref\n0 {len(objects)+1}\n0000000000 65535 f \n'.encode()
    for offset in offsets[1:]:data+=f'{offset:010d} 00000 n \n'.encode()
    data+=f'trailer << /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF'.encode();path.write_bytes(data)

class PDFTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=core.OUT/'cache');self.root=Path(self.temp.name)
    def tearDown(self):self.temp.cleanup()
    def extract(self,images=(),**kwargs):
        p=self.root/'input.pdf';fixture(p,images,**kwargs);before=sha_file(p);rows,summary=extract_pdf(p,geometry=False)
        self.assertEqual(before,sha_file(p));return rows,summary
    def test_embedded_jpeg(self):
        rows,s=self.extract([(photo(),30,300,300,300)],jpeg=True)
        self.assertEqual(len(rows),1);self.assertEqual(rows[0]['extraction_method'],'embedded_raster');self.assertEqual(rows[0]['compressed_format'],'jpeg');self.assertFalse(s['failures'])
    def test_surrounding_text_is_not_photo(self):
        rows,_=self.extract([(photo(),30,300,300,300)],text=True)
        self.assertEqual(len(rows),1);im=core.model_pixels(rows[0]);self.assertEqual(im.size,(300,300));self.assertEqual(im.tobytes(),photo().tobytes())
    def test_multiple_photos(self):
        rows,_=self.extract([(photo(),10,100,200,200),(photo((320,300)),300,400,220,200)])
        self.assertEqual(len(rows),2)
    def test_logo_rejected(self):
        rows,_=self.extract([(Image.new('RGB',(40,40),'red'),10,100,40,40)])
        self.assertTrue(rows);self.assertEqual(rows[0]['automatic_rejection'],'SMALL_ASSET');self.assertFalse(any(r['eligible_for_visual_benchmark'] for r in rows))
    def test_blank_margins_do_not_reject_narrow_photo(self):
        image=Image.new('RGB',(500,500),'white');image.paste(photo((110,480)),(195,10))
        rows,_=self.extract([(image,10,100,200,200)])
        self.assertIsNone(rows[0]['automatic_rejection']);self.assertEqual((rows[0]['width'],rows[0]['height']),(500,500))
    def test_duplicates(self):
        rows,_=self.extract([(photo(),10,100,200,200),(photo(),300,400,200,200)],reuse=True)
        cluster(rows);self.assertEqual(rows[0]['split_group_id'],rows[1]['split_group_id']);self.assertEqual(rows[0]['pdf_object_id'],rows[1]['pdf_object_id'])
    def test_flattened_fallback(self):
        page=Image.new('RGB',(600,800),'white');page.paste(photo(),(80,250));ImageDraw.Draw(page).text((20,20),'SELLER TEXT',fill='black')
        # Geometry identifies a whole-page object; not eligible as an embedded photo.
        p=self.root/'flat.pdf';fixture(p,[(page,0,0,600,800)])
        geo={1:{'width':600,'height':800,'images':[{'object_id':'4','bbox':[0,0,600,800]}]}}
        with patch('scripts.vision_benchmark.extract_real_pdfs.placements',return_value=(geo,'AVAILABLE')):rows,s=extract_pdf(p)
        self.assertEqual(s['render_fallback_pages'],[1]);self.assertTrue(rows);self.assertTrue(all(r['extraction_method']=='rendered_page_crop' for r in rows));self.assertTrue(all(r['crop_bbox'][2]*r['crop_bbox'][3]<.85*np.prod(r['render_dimensions']) for r in rows))
    def test_text_only_page(self):
        rows,_=self.extract(text='heavy');self.assertEqual(rows,[])
    def test_multisurface_stays_one(self):
        rows,_=self.extract([(photo(),0,0,300,300)]);self.assertEqual(len(rows),1);self.assertEqual(rows[0]['width'],300)
    def test_unsafe_dimensions(self):
        with self.assertRaises(ValueError):bounded_size(999999,999999)
        rows,s=self.extract([(photo(),0,0,300,300)],huge=True);self.assertEqual(rows,[]);self.assertTrue(s['failures'])
    def test_corrupt_continues(self):
        p=self.root/'bad.pdf';p.write_bytes(b'%PDF-corrupt');rows,s=extract_pdf(p);self.assertFalse(rows);self.assertTrue(s['failures']);self.assertTrue(s['source_unchanged'])
    def test_no_text_or_production_boundary(self):
        for name in ['extract_real_pdfs.py','pdf_placements.py','review_real_assets.py','real_predictions.py']:
            code=Path(__file__).with_name(name).read_text()
            for token in ['extract_text(', 'get_text(', 'pytesseract','ocr-service','enqueueGarment','saveProfile']:self.assertNotIn(token,code)
    def test_manual_gate_and_polygon_validation(self):
        row={'source_image_id':'abc','automatic_rejection':None}
        review={'source_image_id':'abc','reviewer':'tester','reviewer_kind':'human','product_photo':'UNCERTAIN','eligibility':'VISUAL_BENCHMARK_ELIGIBLE'}
        with self.assertRaises(ValueError):validate_asset_review(review,row)
        review['product_photo']='PRODUCT_PHOTO';review['surfaces']=[{'surface_id':'one','segmentation':[[0,0],[1,0],[1,1]],'visibility':'partial'}]
        self.assertEqual(validate_asset_review(review,row),review)
        review['surfaces'][0]['segmentation'][0]=[2,0]
        with self.assertRaises(ValueError):validate_asset_review(review,row)
    def test_historical_run_protected(self):
        with self.assertRaises(ValueError):refresh('v0-first')
    def test_rendered_crops_need_boundary_confirmation(self):
        row={'source_image_id':'crop','extraction_method':'rendered_page_crop'}
        r={'source_image_id':'crop','reviewer':'test','reviewer_kind':'human','product_photo':'PRODUCT_PHOTO','eligibility':'VISUAL_BENCHMARK_ELIGIBLE'}
        with self.assertRaises(ValueError):validate_asset_review(r,row)
        r['photo_bounds_confirmed']=True;validate_asset_review(r,row)
    def test_memory_and_paths(self):
        with self.assertRaises(ValueError):core.safe_output(core.ROOT/'datasets/real/output.png')
        with self.assertRaises(ValueError):core.run_folder('../v0-first')
    def test_review_persistence_and_duplicate_gate(self):
        rows,_=self.extract([(photo(),10,100,200,200),(photo(),300,400,200,200)],reuse=True);cluster(rows)
        rows[0]['duplicate_of']=None;rows[1]['duplicate_of']=rows[0]['source_image_id']
        core.write_rows(self.root/'pdf-candidates.jsonl',rows)
        with patch('scripts.vision_benchmark.review_real_assets.run_folder',return_value=self.root):
            for row in rows:
                save_review('test',{'source_image_id':row['source_image_id'],'reviewer':'test','reviewer_kind':'assistant','product_photo':'PRODUCT_PHOTO','eligibility':'VISUAL_BENCHMARK_ELIGIBLE','has_visible_text':False,'text_boxes':[],
                  'surfaces':[{'surface_id':'one','segmentation':[[.1,.1],[.9,.1],[.9,.9]],'visibility':'partial'}]})
            saved=core.read_rows(self.root/'real-manifest.jsonl');self.assertEqual(sum(r['eligible_for_visual_benchmark'] for r in saved),1)
            self.assertTrue(all(not r['production_training_allowed'] for r in saved))
            ann=core.read_rows(self.root/'surface-annotations.jsonl');self.assertTrue(all(s['review_status']=='assistant_draft' for a in ann for s in a['surfaces']))
            self.assertEqual(ann[0]['width'],300);self.assertEqual(ann[0]['coordinate_system'],'normalized_xy')
    def test_text_only_eligibility_does_not_enter_main_benchmark(self):
        rows,_=self.extract([(photo(),10,100,200,200)]);cluster(rows);rows[0]['duplicate_of']=None
        core.write_rows(self.root/'pdf-candidates.jsonl',rows)
        with patch('scripts.vision_benchmark.review_real_assets.run_folder',return_value=self.root):
            save_review('test',{'source_image_id':rows[0]['source_image_id'],'reviewer':'test','reviewer_kind':'human','product_photo':'PRODUCT_PHOTO','eligibility':'TEXT_SENSITIVITY_ONLY','has_visible_text':True,'text_boxes':[[.1,.1,.2,.2]],'surfaces':[]})
            self.assertFalse(core.read_rows(self.root/'real-manifest.jsonl')[0]['eligible_for_visual_benchmark'])

if __name__=='__main__':unittest.main()
