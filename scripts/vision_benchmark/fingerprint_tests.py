import copy
import inspect
import unittest
import tempfile
from pathlib import Path
from PIL import Image,ImageDraw
import numpy as np
from .fingerprint_features import proposals,cluster_proposals,descriptors,medoid,layout,shape_view
from .fingerprint_search import cosine,set_similarity,search,compare,rank_value
from .fingerprint import exclusion_mask,extract,embedding
from .fingerprint_report import save_review,evaluate_reviews
from .core import OUT,write_rows,read_rows


class FingerprintTests(unittest.TestCase):
    def repeated(self):
        im=Image.new('RGB',(180,120),'#777777');d=ImageDraw.Draw(im)
        for x in (25,75,125):d.rectangle([x,40,x+14,54],fill='white')
        return im,np.ones((120,180),bool),np.ones((32,32,384),float)/np.sqrt(384)

    def record(self,id='a',scope='local'):
        e={'model':'test','dimension':2,'transform':'rgb','vector':[1,0]}
        return {'id':id,'scope':scope,'status':'EVALUATED','duplicate_group':id,'feature_version':'test','whole_embedding':e,
                'regions':[{'pixel_coverage':1,'color':{'observed_color_distribution':[{'lab':[50,0,0],'relative_area':1}]},
                            'motifs':[{'id':'motif','appearance_embedding':e,'structure_embedding':e,'occurrences':[{},{}]}]}]}

    def test_one_repeat_three_occurrences(self):
        im,mask,dense=self.repeated();p=proposals(im,mask,np.zeros_like(mask));groups=cluster_proposals(p,dense,im.size)
        self.assertEqual(len(groups),1);self.assertEqual(len(groups[0]),3)

    def test_plain_no_motif(self):
        self.assertEqual(proposals(Image.new('RGB',(100,100),'pink'),np.ones((100,100),bool),np.zeros((100,100),bool)),[])

    def test_text_exclusion_blocks_candidate_crop(self):
        im,mask,_=self.repeated();exclude=np.zeros_like(mask);exclude[:,15:50]=True
        for p in proposals(im,mask,exclude):
            x,y,x2,y2=p['bbox'];self.assertFalse(exclude[y:y2,x:x2].any())

    def test_exclusion_polygon(self):
        m=exclusion_mask({'ignore_regions':[{'segmentation':[[0,0],[.5,0],[.5,.5],[0,.5]]}]},(20,20))
        self.assertTrue(m[1,1]);self.assertFalse(m[19,19])

    def test_fold_never_intrinsic_layout(self):
        _,m,_=self.repeated();self.assertEqual(layout([],m,(180,120))['layout_quality'],'NOT_COMPARABLE')

    def test_medoid_observed_not_generated(self):
        im,m,dense=self.repeated();p=proposals(im,m,np.zeros_like(m));self.assertIn(medoid(p),p)

    def test_input_boundary_has_no_metadata(self):
        self.assertEqual(list(inspect.signature(extract).parameters),['image','masks','excluded','dense','output'])

    def test_incompatible_embeddings_not_compared(self):
        a=embedding([1]*384,'rgb');b=embedding([1]*384,'gray')
        self.assertIsNone(cosine(a,b));b=copy.deepcopy(a);b['dimension']=2;self.assertIsNone(cosine(a,b))

    def test_no_motifs_means_no_structural_score(self):
        a=self.record();b=self.record('b');b['regions'][0]['motifs']=[]
        c=compare(a,b);self.assertIsNone(c['scores']['motif_structure_similarity']['value'])
        self.assertIsNone(rank_value(c,'same_motif_different_color'))

    def test_same_color_does_not_establish_motif_or_identity(self):
        a=self.record();b=self.record('b');b['regions'][0]['motifs'][0]['structure_embedding']={**b['whole_embedding'],'vector':[-1,0]}
        c=compare(a,b);self.assertAlmostEqual(c['scores']['palette_similarity']['value'],1)
        self.assertAlmostEqual(c['scores']['motif_structure_similarity']['value'],0);self.assertFalse(c['identity_claim'])

    def test_similar_motifs_can_be_different_products(self):
        a=self.record();b=self.record('b');a['product_id']='p1';b['product_id']='p2'
        matches=search([a,b],'local','a','color_independent_design');self.assertEqual(len(matches),1)
        self.assertEqual(a['product_id'],'p1');self.assertEqual(b['product_id'],'p2');self.assertFalse(matches[0]['identity_claim'])

    def test_cross_scope_cannot_return_private_records(self):
        a=self.record();b=self.record('secret','other')
        self.assertEqual(search([a,b],'local','a','similar_overall_design'),[])
        with self.assertRaises(ValueError):search([a,b],'local','secret','similar_overall_design')

    def test_set_matching_penalizes_unmatched_prototypes(self):
        m=self.record()['regions'][0]['motifs'][0]
        score,pairs,coverage=set_similarity([m,m],[m],'appearance_embedding')
        self.assertAlmostEqual(score,.5);self.assertEqual(coverage,.5)

    def test_synthetic_gray_transform_is_not_real_accuracy(self):
        self.assertEqual(shape_view(Image.new('RGB',(10,10),'red')).mode,'RGB')
        self.assertEqual(evaluate_reviews([], {})['color_invariance']['status'],'NOT_EVALUATED')

    def test_assistant_reviews_do_not_score(self):
        r={'kind':'pair','reviewer_kind':'assistant','confirmed_by_human':True,'source_id':'a','target_id':'b','label':'SAME_VISUAL_MOTIF'}
        self.assertEqual(evaluate_reviews([r],{})['reviewed_design_pairs'],0)

    def test_local_review_history_no_identity_mutation(self):
        with tempfile.TemporaryDirectory(dir=OUT/'results',prefix='qa-fingerprint-') as tmp:
            folder=Path(tmp);records=[self.record(),self.record('b')];write_rows(folder/'fingerprints.jsonl',records)
            request={'kind':'pair','source_id':'a','target_id':'b','label':'UNCERTAIN','reviewer':'test fixture','reviewer_kind':'human','confirmed_by_human':True}
            save_review(folder,request);save_review(folder,request)
            self.assertEqual(len(read_rows(folder/'fingerprint-review-history.jsonl')),2)
            self.assertEqual(read_rows(folder/'fingerprints.jsonl'),records)

    def test_no_compare_layout_from_photo_xy(self):
        c=compare(self.record(),self.record('b'))
        self.assertIsNone(rank_value(c,'similar_motif_different_layout'))

    def test_invalid_vector_not_scored(self):
        e={'model':'test','dimension':2,'transform':'rgb','vector':[float('nan'),0]}
        self.assertIsNone(cosine(e,e))

    def test_localized_real_label_contract_and_metric_denominators(self):
        records=[self.record('a'),self.record('b'),self.record('c')]
        for r in records:
            r['partition']='development'
            r['regions'][0]['motifs'][0]['descriptor']=descriptors(Image.new('RGB',(20,20),'red'))
        records[2]['regions'][0]['motifs'][0]['structure_embedding']={**records[2]['whole_embedding'],'vector':[-1,0]}
        base={'kind':'pair','reviewer_kind':'human','confirmed_by_human':True,'source_id':'a','source_motif_id':'motif','target_motif_id':'motif'}
        reviews=[{**base,'target_id':'b','label':'SAME_MOTIF_DIFFERENT_COLOR'},
                 {**base,'target_id':'c','label':'DIFFERENT_MOTIF','scenario':'same_color_different_motif'}]
        result=evaluate_reviews(reviews,{},records)['representation_comparison']['grayscale_dino']['development']
        self.assertEqual(result['pairs'],2);self.assertEqual(result['roc_auc'],1);self.assertEqual(result['reviewed_pool_recall_at_1'],1)
        self.assertIsNone(result['corpus_recall'])

    def test_scope_mismatch_pair_review_rejected(self):
        with tempfile.TemporaryDirectory(dir=OUT/'results',prefix='qa-fingerprint-') as tmp:
            folder=Path(tmp);write_rows(folder/'fingerprints.jsonl',[self.record(),self.record('b','other')])
            with self.assertRaises(ValueError):save_review(folder,{'kind':'pair','source_id':'a','target_id':'b','reviewer':'fixture','reviewer_kind':'human','confirmed_by_human':True,'label':'SIMILAR_MOTIF'})

    def test_fingerprint_has_no_production_queue_or_passport_import(self):
        import scripts.vision_benchmark.fingerprint as module
        source=inspect.getsource(module)
        for token in ('supabase','clothing_profiles','capture_runs','garment-worker'):
            self.assertNotIn(token,source)


if __name__=='__main__':unittest.main()
