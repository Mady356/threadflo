import copy
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
import numpy as np
from PIL import Image
from .protocol import freeze, check_protocol, canonical_hash, native_box
from .sources import verify, sha
from .experiment import analysis_image, rank

class SafetyTests(unittest.TestCase):
    def test_corrupt_or_misbound_sources_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            pack=Path(directory)
            image=Image.new("RGB",(40,30),"blue")
            image.save(pack/"image.jpg")
            row={"id":"C03","file":"image.jpg","sha256":sha((pack/"image.jpg").read_bytes()),"size":[40,30],"source_group":"same-source"}
            (pack/"manifest.json").write_text(json.dumps([row]))
            self.assertEqual(len(verify(pack)),1)
            (pack/"image.jpg").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"hash mismatch"):
                verify(pack)

    def test_duplicate_images_do_not_enter_each_others_pool(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            pack=root/"pack";pack.mkdir()
            image=Image.fromarray(np.random.default_rng(4).integers(0,255,(40,30,3),dtype=np.uint8))
            image.save(pack/"first.jpg")
            (pack/"second.jpg").write_bytes((pack/"first.jpg").read_bytes())
            rows=[{"id":iid,"file":file,"sha256":sha((pack/file).read_bytes()),"size":[30,40],"source_group":"same"}
                  for iid,file in [("C03","first.jpg"),("C04","second.jpg")]]
            (pack/"manifest.json").write_text(json.dumps(rows))
            (pack/"comparison-cases.csv").write_text("image_a,image_b,provisional_case,question_or_rationale\n")
            plan=freeze(pack,root/"results")
            self.assertEqual(len(plan["near_duplicate_policy"]["matches"]),1)
            self.assertTrue(all(not row["pool"] for row in plan["rows"]))
            check_protocol(plan)
            changed=copy.deepcopy(plan);changed["gallery_ids"].append("tampered")
            with self.assertRaisesRegex(ValueError,"protocol changed"):
                check_protocol(changed)

    def test_model_pixels_drop_metadata_and_preserve_upright_geometry(self):
        source=Image.new("RGB",(2000,1000),"red")
        source.info["filename"]="secret-expected-mate"
        prepared=analysis_image(source)
        self.assertEqual(prepared.size,(512,256))
        self.assertEqual(prepared.info,{})
        self.assertEqual(native_box([.1,.2,.8,.9],(100,200)),[10,40,80,180])

    def test_no_whole_image_fallback_for_missing_decoration(self):
        item={"fingerprint":{"regions":[],"whole_embedding":{"model":"test","dimension":2,"transform":"rgb","vector":[1,0]}},
              "automatic":[],"marked":[]}
        self.assertEqual(rank("fingerprint_whole",item,item)[0],1)
        self.assertIsNone(rank("fingerprint_repeat_structure",item,item)[0])
        self.assertIsNone(rank("marked_region_rgb",item,item)[0])
        self.assertIsNone(rank("automatic_region_gray",item,item)[0])

class FrozenStudyTests(unittest.TestCase):
    def setUp(self):
        import os
        study=os.environ.get("THREADFLO_CAP_STUDY")
        if not study:self.skipTest("Set THREADFLO_CAP_STUDY for frozen public pack checks")
        self.root=Path(study)
        self.plan=json.loads((self.root/"results/protocol.json").read_text())
        check_protocol(self.plan)

    def test_methods_preserve_the_frozen_gallery_and_queries(self):
        ranks=json.loads((self.root/"results/ranked-results.json").read_text())
        rows={r["id"]:r for r in self.plan["rows"]}
        self.assertEqual(len(ranks),len(self.plan["gallery_ids"])*len(self.plan["methods"]))
        for row in ranks:
            query=row["query"]
            self.assertNotIn(query,row["full_order"])
            self.assertEqual(row["candidate_pool_count"],len(rows[query]["pool"]))
            observed=set(row["full_order"])|{x["id"] for x in row["unavailable"]}
            self.assertEqual(observed,set(rows[query]["pool"]))
            self.assertTrue(set(row["full_order"])<=set(self.plan["gallery_ids"]))
            scores=[r["score"] for r in row["top5"]]
            self.assertEqual(scores,sorted(scores,reverse=True))
            self.assertEqual(row["independent_human_labels"],0)

    def test_no_accuracy_appears_without_independent_labels(self):
        result=json.loads((self.root/"results/summary.json").read_text())
        for key in ("retrieval_top1","retrieval_top5","verification_given_retrieval","reviewed_no_match_false_suggestions"):
            self.assertIsNone(result[key])
        self.assertEqual(result["reviewed_metric_denominator"],0)
        self.assertEqual(result["external_provider_calls"],0)
        self.assertFalse(result["same_scene"]["independent_photo_metric"])

    def test_evidence_files_and_coordinate_lineage_exist(self):
        rows=json.loads((self.root/"results/crop-provenance.json").read_text())
        for row in rows:
            path=self.root/row["file"]
            self.assertTrue(path.is_file())
            if row.get("sha256"):
                self.assertEqual(sha(path.read_bytes()),row["sha256"])
            if "bbox_analysis_xyxy" in row:
                x,y,X,Y=row["bbox_analysis_xyxy"]
                w,h=row["analysis_size"]
                self.assertTrue(0<=x<X<=w and 0<=y<Y<=h)
            if row.get("bbox_full_original_xyxy"):
                self.assertIsNotNone(row["full_original_sha256"])
        diagnostics=json.loads((self.root/"results/query-diagnostics.json").read_text())
        self.assertTrue(diagnostics)
        for row in diagnostics:
            self.assertEqual(row["false_suggestion_outcome"],"PENDING_INDEPENDENT_REVIEW")
            for path in row["evidence_crop_files"]:
                self.assertTrue((self.root/path).is_file())

    def test_blind_packet_contains_no_source_ids_or_predictions(self):
        path=self.root/"results/blind-review/review.html"
        text=path.read_text()
        data=text.split('<script id="review-data" type="application/json">')[1].split("</script>")[0]
        rows=json.loads(data)
        with zipfile.ZipFile(self.root/"results/blind-review-packet.zip") as archive:
            self.assertNotIn("review-key.json",archive.namelist())
            self.assertIn("review.html",archive.namelist())
        self.assertEqual(len(rows["pairs"]),12)
        for iid in self.plan["gallery_ids"]:
            self.assertNotIn(iid,data)
        self.assertNotIn("score",data)
        self.assertNotIn("provisional_case",data)
        self.assertIn("reviewer identifier",text)
        self.assertIn("independent_blind_self_attested",text)

if __name__=="__main__":
    unittest.main()
