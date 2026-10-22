import unittest
import numpy as np
from .qwen import parse_answer,token_constraint,choice_token_ids,choice_prompt,VOCAB


class QwenEvaluationTests(unittest.TestCase):
    def test_summary_separates_valid_abstention_format_error_and_inference_failure(self):
        from .qwen_evaluation import summarize
        rows=[{'status':'EVALUATED','truth':'checked','prediction':'UNKNOWN','output_valid':True,'runtime_ms':2.},
              {'status':'EVALUATED','truth':'checked','prediction':'UNMAPPABLE','output_valid':False,'output_error':'JSON_PARSE_ERROR','runtime_ms':3.},
              {'status':'INFERENCE_FAILURE','truth':'checked','prediction':None,'output_valid':False,'runtime_ms':None}]
        result=summarize(rows,['checked'])
        self.assertEqual((result['requested'],result['evaluated'],result['output_valid'],result['abstentions']),(3,2,1,1))
        self.assertEqual(result['metrics_completed_only']['coverage'],0.)
        self.assertEqual(result['output_errors'],{'JSON_PARSE_ERROR':1})

    def test_choice_scoring_has_explicit_unknown_and_single_token_options(self):
        class Tokenizer:
            def encode(self,text,add_special_tokens=False):return [ord(c) for c in text]
        labels,ids=choice_token_ids(Tokenizer(),'category')
        self.assertEqual(labels[-1],'UNKNOWN');self.assertEqual(len(ids),len(set(ids)))
        self.assertIn('Choose UNKNOWN',choice_prompt('category'))
    def test_format_and_semantic_abstention_have_distinct_denominators(self):
        self.assertEqual(parse_answer('{"pattern_family":"UNKNOWN"}','pattern'),
          {'prediction':'UNKNOWN','output_valid':True,'output_error':None})
        self.assertEqual(parse_answer('{"pattern_family":"paisley"}','pattern')['output_error'],'OUT_OF_VOCABULARY')
        self.assertEqual(parse_answer('{"wrong_key":"striped"}','pattern')['output_error'],'SCHEMA_ERROR')
        self.assertEqual(parse_answer('{"pattern_family":','pattern',True)['output_error'],'TOKEN_LIMIT')
        self.assertEqual(parse_answer('nonsense','pattern')['output_error'],'JSON_PARSE_ERROR')

    def test_constraint_accepts_only_complete_declared_json(self):
        import json
        class Tokenizer:
            def encode(self,text,add_special_tokens=False):return [ord(c) for c in text]
        tokenizer=Tokenizer();allowed,limit=token_constraint(tokenizer,'pattern',2,0)
        for label in [*VOCAB['pattern'],'UNKNOWN']:
            tokens=[8,9]
            for token in tokenizer.encode(json.dumps({'pattern_family':label})):
                self.assertIn(token,allowed(0,np.array(tokens)));tokens.append(token)
            self.assertEqual(allowed(0,np.array(tokens)),[0]);self.assertLess(len(tokens)-2,limit)
        self.assertEqual(allowed(0,np.array([8,9])),[ord('{')])
        with self.assertRaises(ValueError):allowed(0,np.array([8,9,ord('x')]))
