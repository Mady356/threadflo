import io
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from scripts.vision_specialists.border import localize_automatically, measure_region
from scripts.vision_specialists.colour import delta_e, measure, name_lab
from scripts.vision_specialists.common import assert_groups, load_mask
from scripts.vision_specialists.evaluate import pattern_metrics
from scripts.vision_specialists.fashionpedia import import_fashionpedia, pattern_states
from scripts.vision_specialists.features import RENDER_STATISTIC, render_statistic
from scripts.vision_specialists.generate import generate
from scripts.vision_specialists.motif import rank_gallery

ROOT = Path(__file__).resolve().parents[2]


class SpecialistExperimentTests(unittest.TestCase):
    def test_render_statistic_uses_pixels_only(self):
        image = Image.new("RGB", (32, 32), (240, 240, 240))
        for x in range(4, 28, 6):
            ImageDraw.Draw(image).rectangle((x, 4, x + 2, 28), fill=(20, 40, 180))
        mask = np.zeros((32, 32), bool)
        mask[4:28, 4:28] = True
        first = render_statistic(image, mask)
        self.assertEqual(first, render_statistic(image, mask))
        self.assertTrue(RENDER_STATISTIC["notUsed"])
        changed = image.copy()
        changed.putpixel((10, 10), (255, 0, 0))
        self.assertNotEqual(first, render_statistic(changed, mask))
    def test_generator_groups_and_colour(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            manifest = generate(out, seed=18, prototypes_per_kind=4)
            assert_groups(manifest["examples"])
            self.assertTrue(all(not example["permissions"]["productionEligible"] for example in manifest["examples"]))
            solid = next(example for example in manifest["examples"] if example["id"] == "solid-03-base")
            measured = measure(Image.open(out / solid["image"]), np.asarray(Image.open(out / solid["mask"]).convert("L")) > 0)
            expected = np.clip(np.asarray(solid["colour"]["intendedRgb"], float) * solid["colour"]["illumination"], 0, 255)
            flat = measure(Image.new("RGB", (8, 8), tuple(int(round(v)) for v in expected)), np.ones((8, 8), bool))
            self.assertLess(delta_e(measured["lab"], flat["lab"]), 1)
            self.assertIsNone(measured["confidence"])
            self.assertFalse(measured["physicalFabricColour"])
            self.assertTrue(name_lab(np.asarray(measured["lab"]))["name"])
            self.assertNotEqual(measured["version"], name_lab(np.asarray(measured["lab"]))["version"])

    def test_unknown_is_not_negative_and_abstention_is_not_correct(self):
        metrics = pattern_metrics([
            {"population": "synthetic", "split": "test", "attributes": {"stripes": {"truth": "unknown", "prediction": "negative"}}},
            {"population": "synthetic", "split": "test", "attributes": {"stripes": {"truth": "positive", "prediction": "abstain"}}},
            {"population": "synthetic", "split": "test", "attributes": {"stripes": {"truth": "negative", "prediction": "positive"}}},
        ], "synthetic")
        stripes = metrics["labels"]["stripes"]
        self.assertEqual(stripes["support"]["positive"], 1)
        self.assertEqual(stripes["abstentions"]["numerator"], 1)
        self.assertEqual(stripes["accuracy"]["overall"]["numerator"], 0)
        self.assertEqual(stripes["falsePositives"]["numerator"], 1)
        self.assertEqual(stripes["precision"]["denominator"], 1)

    def test_rank_is_not_acceptance(self):
        vector = [1.0, 0.0]
        result = rank_gallery({"imageSha256": "q", "vector": vector}, [
            {"id": "same", "structureId": "a", "imageSha256": "q", "vector": vector},
            {"id": "other", "structureId": "b", "imageSha256": "g", "vector": vector},
        ])
        self.assertFalse(result["accepted"])
        self.assertEqual(result["ranked"][0]["id"], "other")

    def test_border_without_review_is_unsupported(self):
        self.assertEqual(localize_automatically(None)["outcome"], "unsupported")
        self.assertIsNone(measure_region(np.zeros((12, 12), bool), None)["centimetres"])
        edge = np.zeros((20, 20), bool)
        edge[:2, :] = True
        self.assertEqual(measure_region(edge, "border")["edgeFraction"], 1)

    def test_fashionpedia_permission_mask_and_validation_split(self):
        with tempfile.TemporaryDirectory() as directory:
            root, out = Path(directory) / "src", Path(directory) / "out"
            root.mkdir()
            image = Image.new("RGB", (16, 16), (20, 30, 40))
            buffer = io.BytesIO()
            image.save(buffer, "PNG")
            raw = buffer.getvalue()
            payload = {"images": [{"id": 1, "file_name": "a.png", "width": 16, "height": 16}, {"id": 2, "file_name": "missing.png", "width": 16, "height": 16}],
                       "annotations": [{"id": 7, "image_id": 1, "segmentation": [[0, 0, 15, 0, 15, 15, 0, 15]], "attribute_ids": [3, 9]},
                                       {"id": 8, "image_id": 1, "segmentation": {"counts": "compressed"}, "attribute_ids": []}],
                       "attributes": [{"id": 3, "name": "floral", "supercategory": "textile pattern"}, {"id": 9, "name": "paisley", "supercategory": "textile pattern"}]}
            (root / "instances_attributes_val2020.json").write_text(json.dumps(payload))
            with zipfile.ZipFile(root / "val_test2020.zip", "w") as handle:
                handle.writestr("a.png", raw)
                handle.writestr("../escape.png", raw)
                handle.writestr("unlabelled.png", raw)
            blocked = import_fashionpedia(root, out / "blocked", permit_research=False)
            self.assertEqual(blocked["examples"], [])
            imported = import_fashionpedia(root, out / "research", permit_research=True)
            self.assertEqual(len(imported["examples"]), 1)
            example = imported["examples"][0]
            self.assertEqual(example["split"], "test")
            self.assertEqual(example["pattern"]["floral"], "positive")
            self.assertEqual(example["pattern"]["stripes"], "unknown")
            self.assertNotIn("negative", example["pattern"].values())
            self.assertEqual(example["maskSource"], "fashionpedia_ground_truth_segmentation")
            self.assertFalse(example["predictedMask"])
            self.assertEqual(example["source"]["unmappedLabels"][0]["name"], "paisley")
            self.assertFalse(example["permissions"]["productionEligible"])
            self.assertGreaterEqual(imported["excluded"]["unsafe_archive_members"], 1)
            self.assertGreaterEqual(imported["unlabelledArchives"]["validation"], 1)
            self.assertIn("unsupported_mask", imported["excluded"])
            states, _, protocol = pattern_states(
                ["plain (pattern)", "applique(a)"],
                {"plain (pattern)": "textile pattern", "applique(a)": "textile finishing, manufacturing techniques"},
            )
            self.assertEqual(protocol, "listed_textile_pattern_only")
            self.assertEqual(states["solid"], "positive")
            self.assertEqual(states["floral"], "unknown")
            self.assertNotIn("negative", states.values())
            train_image = Image.new("RGB", (8, 8), (9, 8, 7))
            train_buffer = io.BytesIO()
            train_image.save(train_buffer, "PNG")
            train_payload = {"images": [{"id": 1, "file_name": "same-id.png", "width": 8, "height": 8}],
                             "annotations": [{"id": 7, "image_id": 1, "segmentation": [[0, 0, 7, 0, 7, 7, 0, 7]], "attribute_ids": [3]}],
                             "attributes": [{"id": 3, "name": "floral", "supercategory": "textile pattern"}]}
            (root / "instances_attributes_train2020.json").write_text(json.dumps(train_payload))
            with zipfile.ZipFile(root / "train2020.zip", "w") as handle:
                handle.writestr("same-id.png", train_buffer.getvalue())
            collided = import_fashionpedia(root, out / "collided", permit_research=True)
            by_role = {example["source"]["role"]: example for example in collided["examples"]}
            self.assertEqual(set(by_role), {"train", "validation"})
            self.assertNotEqual(by_role["train"]["mask"], by_role["validation"]["mask"])
            for example in by_role.values():
                self.assertEqual(load_mask(out / "collided" / example["mask"]).shape, (example["height"], example["width"]))

    def test_group_leakage_and_production_gate(self):
        with self.assertRaises(ValueError):
            assert_groups([
                {"group": "same", "split": "train", "source": {"imageSha256": "a"}},
                {"group": "same", "split": "test", "source": {"imageSha256": "b"}},
            ])
        with tempfile.TemporaryDirectory() as directory:
            dataset = Path(directory) / "research.json"
            dataset.write_text(json.dumps({"purpose": "research", "examples": []}))
            completed = subprocess.run([sys.executable, str(ROOT / "scripts/train-dino-specialists.py"), str(dataset), "--output", str(Path(directory) / "out")], capture_output=True, text=True)
            self.assertNotEqual(completed.returncode, 0)
            self.assertIn("Research data cannot create a production candidate", completed.stderr)


if __name__ == "__main__":
    unittest.main()
