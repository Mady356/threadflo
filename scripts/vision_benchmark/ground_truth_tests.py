import copy
import unittest
import tempfile
from unittest.mock import patch
from pathlib import Path
from .ground_truth import confirmed, record_confirmations, validate_new, select_surfaces, VOCAB


class HumanGroundTruthTests(unittest.TestCase):
    def fixture(self):
        return {'source_image_id': 'x', 'reviewer': 'Human test fixture', 'reviewer_kind': 'human',
                'review_version': 0, 'surfaces': [{'surface_id': 's', 'segmentation': [[0,0],[1,0],[1,1]],
                                                 'design_review': {'motif_family': 'plain'}}]}

    def confirm(self, r, entity='s', field='motif_family', value='plain'):
        r['label_confirmations'] = [{'entity_id': entity, 'field': field, 'value': value, 'confirmed_by_human': True}]
        return r

    def test_inherited_human_flag_is_not_truth(self):
        r = self.fixture();r['surfaces'][0]['design_review']['human_verified'] = True
        self.assertEqual(confirmed(r), {})

    def test_assistant_cannot_confirm(self):
        r = self.confirm(self.fixture());r['reviewer_kind'] = 'assistant'
        with self.assertRaises(ValueError):record_confirmations('v4-test', r, {})

    def test_value_must_match(self):
        with self.assertRaises(ValueError):record_confirmations('v4-test', self.confirm(self.fixture(), value='floral_like'), {})

    def test_server_provenance_and_previous_value(self):
        old = self.fixture();r = self.confirm(copy.deepcopy(old));r['label_events'] = [{'forged': True}]
        saved = record_confirmations('v4-test', r, old);e = saved['label_events'][0]
        self.assertEqual(e['previous_value'], 'plain');self.assertEqual(e['benchmark_run_id'], 'v4-test')
        self.assertEqual(e['label_version'], 1);self.assertIn(('s', 'motif_family'), confirmed(saved))

    def test_changing_then_reverting_draft_does_not_restore_confirmation(self):
        old = record_confirmations('v4-test', self.confirm(self.fixture()), {})
        r = copy.deepcopy(old);r['surfaces'][0]['design_review']['motif_family'] = 'mixed'
        r = record_confirmations('v4-test', r, old)
        reverted = copy.deepcopy(r);reverted['surfaces'][0]['design_review']['motif_family'] = 'plain'
        reverted = record_confirmations('v4-test', reverted, r)
        self.assertNotIn(('s', 'motif_family'), confirmed(reverted));self.assertEqual(len(reverted['label_events']), 3)

    def test_stale_review_rejected(self):
        old = self.fixture();old['review_version'] = 1
        with self.assertRaises(ValueError):validate_new(self.fixture(), {'source_image_id':'x'}, old, [], {})

    def test_frozen_geometry(self):
        old = self.fixture();r = copy.deepcopy(old);r['surfaces'][0]['segmentation'][0] = [.2,.2]
        with self.assertRaises(ValueError):validate_new(r, {'source_image_id':'x'}, old, [], {})

    def test_unknown_not_assessable_distinct(self):
        self.assertIn('unknown', VOCAB['motif_family']);self.assertIn('not_assessable', VOCAB['motif_family'])
        self.assertIn('mixed', VOCAB['relative_scale']);self.assertIn('beige', VOCAB['ground_color_family'])

    def test_invalid_pair_rejected(self):
        old = self.fixture();r = copy.deepcopy(old);r['motif_pair_reviews'] = [{'pair_id':'no','relation':'DIFFERENT'}]
        with self.assertRaises(ValueError):validate_new(r, {'source_image_id':'x'}, old, [], {})

    def test_exhaustive_requires_confirmed_regions(self):
        r = self.fixture();r['surfaces'][0]['design_review']['coverage_exhaustive'] = True
        r['surfaces'].append({'surface_id':'d','region_kind':'decoration','parent_surface_id':'s','segmentation':[[0,0],[1,0],[1,1]],'region_label':'plain_field'})
        with self.assertRaises(ValueError):record_confirmations('v4-test', self.confirm(r,field='coverage_exhaustive',value=True), {})

    def test_deterministic_duplicate_unique_selection(self):
        rows = [{'source_image_id':str(i),'split_group_id':str(i//2),'benchmark_partition':'development'} for i in range(12)]
        reviews = {r['source_image_id']: self.fixture() for r in rows}
        a = select_surfaces(rows, reviews, 5);b = select_surfaces(list(reversed(rows)), reviews, 5)
        self.assertEqual(a,b);self.assertEqual(len({r['split_group_id'] for r in a}),5)

    def test_unconfirmed_empty_accents_not_truth(self):
        r=self.fixture();r['surfaces'][0]['design_review']['accent_color_families']=[]
        self.assertNotIn(('s','accent_color_families'),confirmed(r))

    def test_local_save_retains_provenance_and_history(self):
        from .core import OUT, write_rows, write_json, read_rows
        from .review_real_assets import save_review
        with tempfile.TemporaryDirectory(dir=OUT/'results',prefix='qa-v4-') as temp:
            folder=Path(temp);old=self.fixture()
            old.update(product_photo='PRODUCT_PHOTO',eligibility='VISUAL_BENCHMARK_ELIGIBLE',annotation_complete=False)
            row={'source_image_id':'x','sha256':'a'*64,'width':20,'height':20,'rights_status':'unknown','production_training_allowed':False}
            write_rows(folder/'pdf-candidates.jsonl',[row]);write_rows(folder/'asset-reviews.jsonl',[old]);write_json(folder/'ground-truth-protocol.json',{})
            with patch('scripts.vision_benchmark.review_real_assets.run_folder',return_value=folder):
                saved=save_review(folder.name,self.confirm(copy.deepcopy(old)))
                self.assertEqual(saved['review_version'],1)
                self.assertEqual(len(read_rows(folder/'asset-review-history.jsonl')),1)
                self.assertIn(('s','motif_family'),confirmed(read_rows(folder/'asset-reviews.jsonl')[0]))
                with self.assertRaises(ValueError):save_review(folder.name,self.confirm(copy.deepcopy(old)))
                self.assertEqual(len(read_rows(folder/'asset-review-history.jsonl')),1)
                self.assertFalse(read_rows(folder/'surface-annotations.jsonl')[0]['production_training_allowed'])


if __name__ == '__main__':unittest.main()
