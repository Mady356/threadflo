"""Exact agreement with independent AI assessments, never claimed human matching accuracy."""
import pathlib,json,csv,collections,sys,hashlib,datetime,statistics,re
R=pathlib.Path(sys.argv[1]);W=pathlib.Path(__file__).resolve().parents[2];B=W/'docs/vision/classification/benchmark';tax=json.loads((W/'lib/vision/category/taxonomies/cap.v1.1.json').read_text());attrs=tax['attributes'];fields=[a for a in attrs if a['knowledge_kind']!='supplied'];fi={a['id']:i for i,a in enumerate(fields)}
# Freeze checks precede opening held-out answers. Preserve their packet digests and review provenance.
assert (R/'freeze-receipt.json').exists() and (R/'instances.protocol.frozen.json').exists()
reviews={'a':{},'b':{}};mapping=json.loads((R/'reviewer-mapping.private.json').read_text());reviewroot=R/'independent-reviews' if(R/'independent-reviews').exists()else pathlib.Path('/private/tmp/threadflo-visual-review-20261212')
receipts=[]
for side in ['a','b']:
 for name,mp in [('reviewer-'+side,{x['id']:x for x in mapping if x['reviewer']==side}),('heldout-'+side,json.loads((R/'heldout-review-mapping.private.json').read_text())[side])]:
  p=reviewroot/name;labels=json.loads((p/'labels.json').read_text());assert labels['packetSha256']==hashlib.sha256((p/'packet.json').read_bytes()).hexdigest()
  assert len(labels['reviews'])==len(json.loads((p/'packet.json').read_text())['photos'])
  for x in labels['reviews']:
   assert len(x['values'])==len(x['statuses'])==44;reviews[side][mp[x['id']]['sha256']]=x
  receipts.append({'packet':name,'packetSha256':labels['packetSha256'],'labelsSha256':hashlib.sha256((p/'labels.json').read_bytes()).hexdigest(),'photos':len(labels['reviews'])})
opening={'openedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'protocolFreeze':json.loads((R/'freeze-receipt.json').read_text()),'packets':receipts,'authority':'AI development and heldout assessments, no human labels'}
if not(R/'review-opening-receipt.json').exists():(R/'review-opening-receipt.json').write_text(json.dumps(opening,indent=2)+'\n')
else:
 previous=json.loads((R/'review-opening-receipt.json').read_text());assert previous['packets']==receipts and previous['protocolFreeze']==opening['protocolFreeze'];(R/'evaluation-replay-receipt.json').write_text(json.dumps(opening,indent=2)+'\n')
def canon(v,a):
 if a['selection']=='multiple' and v is not None:return sorted(v if isinstance(v,list) else [v])
 return v
def ref(hashes,a,side):
 if a['id'] not in fi:return {'status':'S','value':None}
 vals=[];statuses=[]
 for h in dict.fromkeys(hashes):
  r=reviews[side].get(h)
  if r:statuses.append(r['statuses'][fi[a['id']]]);v=r['values'][fi[a['id']]];vals += [canon(v,a)] if r['statuses'][fi[a['id']]]=='V' else []
 if vals:
  if a['selection']=='multiple':value=sorted({x for v in vals if v is not None for x in v})
  elif all(v==vals[0] for v in vals):value=vals[0]
  else:return {'status':'U','value':None}
  return {'status':'V','value':value}
 return {'status':('I' if statuses and all(x=='I' for x in statuses) else 'H' if statuses and all(x=='H' for x in statuses) else 'P' if 'P' in statuses else 'U'),'value':None}
def csvwrite(name,rows):
 keys=list(dict.fromkeys(k for row in rows for k in row));f=(R/name).open('w');w=csv.DictWriter(f,keys);w.writeheader();w.writerows({k:json.dumps(v,ensure_ascii=False) if isinstance(v,(dict,list)) else v for k,v in row.items()}for row in rows);f.close()
groups=json.loads((R/'groups.normalized.json').read_text());old=json.loads((B/'group-results.json').read_text());products=json.loads((R/'products.prepared.json').read_text());pmap={p['id']:p for p in products};rows=[]
for g in groups+[{**g,'method':'baseline','split':'development','images':[i['sha256']for i in g['images']],'eligibleComparison':True,'photoIndex':g.get('photoIndex',0)} for g in old if g['mode']=='single']:
 amap={a['key']:a for a in g['attributes']}
 for a in attrs:
  pred=amap.get(a['id'],{'status':'unsupported','value':None,'reason':'not_in_executor'});hashes=pred.get('sourceImages') or g['images'];ra=ref(hashes,a,'a');rb=ref(hashes,a,'b');visible=ra['status']==rb['status']=='V';consensus=visible and ra['value']==rb['value'] and ra['value'] is not None;proposed=pred['status']=='proposed';pv=canon(pred.get('value'),a);exact=proposed and consensus and pv==ra['value'];unsupported=proposed and ra['status']==rb['status'] and ra['status'] in ['H','I'];jaccard=None
  if proposed and consensus and isinstance(pv,list) and isinstance(ra['value'],list):jaccard=len(set(pv)&set(ra['value']))/max(1,len(set(pv)|set(ra['value'])))
  rows.append({'group':g['id'],'product':g['product'],'split':g['split'],'method':g['method'],'photoIndex':g.get('photoIndex',0),'comparisonEligible':g.get('eligibleComparison',False),'attribute':a['id'],'kind':a['knowledge_kind'],'status':pred['status'],'value':pv,'reason':pred.get('reason'),'reviewerA_status':ra['status'],'reviewerA_value':ra['value'],'reviewerB_status':rb['status'],'reviewerB_value':rb['value'],'bothVisible':visible,'consensusValue':consensus,'exactAgreement':exact,'incorrectAgainstAIConsensus':proposed and consensus and not exact,'unsupportedAgainstBothAIReviews':unsupported,'reviewerDisputedOrUnresolved':not consensus,'multiValueJaccard':jaccard})
csvwrite('per-observation.csv',rows)
metrics=[]
for split in ['development','heldout']:
 for method in ['baseline','A','B','C','D','E']:
  for scope in ['all_photos','primary','controlled']:
   for a in attrs:
    rr=[r for r in rows if r['split']==split and r['method']==method and r['attribute']==a['id'] and (scope!='primary' or r['photoIndex']==0) and (scope!='controlled' or r['comparisonEligible'] and r['photoIndex']==0)]
    if not rr:continue
    proposed=[r for r in rr if r['status']=='proposed'];vis=[r for r in rr if r['bothVisible']];cons=[r for r in rr if r['consensusValue']];scored=[r for r in proposed if r['consensusValue']]
    metrics.append({'split':split,'method':method,'scope':scope,'attribute':a['id'],'kind':a['knowledge_kind'],'n':len(rr),'proposed':len(proposed),'overallCoverage':len(proposed)/len(rr),'bothAIVisible':len(vis),'proposedWhenBothVisible':sum(r['status']=='proposed' for r in vis),'visibleConditionalCoverage':sum(r['status']=='proposed' for r in vis)/len(vis) if vis else None,'AIConsensusValues':len(cons),'scoredProposals':len(scored),'exactAgreements':sum(r['exactAgreement']for r in scored),'incorrectSuggestionsVsAI':sum(r['incorrectAgainstAIConsensus']for r in rr),'agreementAmongScoredProposals':sum(r['exactAgreement']for r in scored)/len(scored)if scored else None,'abstentions':sum(r['status']=='abstained'for r in rr),'apiErrors':sum(r['status']=='api_error'for r in rr),'unsupportedExecutor':sum(r['status']=='unsupported'for r in rr),'unsupportedClaimsVsBothAI':sum(r['unsupportedAgainstBothAIReviews']for r in rr),'unresolvedReviewReference':sum(not r['consensusValue']for r in rr)})
csvwrite('per-attribute.csv',metrics)
# Full independent reviewer agreement, independent of any model outputs.
agreement=[]
for a in fields:
 for split in ['development','heldout']:
  hashes=[f['sha256'] for p in products if p['split']==split for f in p['photos']];pairs=[(ref([h],a,'a'),ref([h],a,'b'))for h in hashes];vv=[(x,y)for x,y in pairs if x['status']==y['status']=='V'];agreement.append({'attribute':a['id'],'split':split,'photos':len(pairs),'sameVisibilityStatus':sum(x['status']==y['status']for x,y in pairs),'bothVisible':len(vv),'exactValueAgreement':sum(x['value']==y['value']for x,y in vv),'valueAgreementRate':sum(x['value']==y['value']for x,y in vv)/len(vv)if vv else None,'authority':'two independent AI reviews, not human accuracy'})
csvwrite('reviewer-agreement.csv',agreement)
# Account for every original evaluation first-photo abstention, without pretending prompts vs model limits are causally separable.
causes=[];baseline_rows=[g for g in old if g['mode']=='single'and g['photoIndex']==0 and g['split']=='evaluation'];oldtax=json.loads((W/'lib/vision/category/taxonomies/cap.v1.json').read_text());olddefs={a['id']:a for a in oldtax['attributes']}
for g in baseline_rows:
 for pred in g['attributes']:
  if pred['status']!='abstained':continue
  a=next(a for a in attrs if a['id']==pred['key']);rr=next(r for r in rows if r['group']==g['id']and r['method']=='baseline'and r['attribute']==a['id']);h=g['images'][0]['sha256'];ra=reviews['a'][h];rb=reviews['b'][h];view=g['views'][0]['view'];viewWrong=view not in ra['views'] and view not in rb['views'] and view not in ['mixed','unknown'];raw=pred['rawChoices'];positiveRaw=any(x not in ['no','insufficient_evidence','not_applicable','missing']for x in raw)
  if rr['reviewerA_status']==rr['reviewerB_status']=='H':cause='missing_photographic_view';certainty='independent_AI_visibility_assessment'
  elif rr['reviewerA_status']=='P' or rr['reviewerB_status']=='P':cause='insufficient_resolution';certainty='AI_assessment; no optical ground truth'
  elif rr['bothVisible']and positiveRaw and pred['reason']=='insufficient_image_evidence':cause='incorrect_view_classification' if viewWrong else 'overly_restrictive_evidence_requirements';certainty='implementation suppressed an explicit raw value despite both AI reviewers finding feature visible'
  elif pred['reason']=='no_supported_value_in_tested_subset'and rr['bothVisible']:cause='incomplete_question_option_subset';certainty='known baseline asks a strict subset of taxonomy options'
  elif not rr['consensusValue']:cause='ambiguous_evidence_or_taxonomy';certainty='reviewers unresolved/disagree; taxonomy causality not established'
  else:cause='question_formulation_or_model_limitation';certainty='cannot separate causes without a further controlled prompt/model study'
  causes.append({'product':g['product'],'attribute':a['id'],'rawChoices':raw,'guardReason':pred['reason'],'reviewerA_status':rr['reviewerA_status'],'reviewerB_status':rr['reviewerB_status'],'dominantView':view,'AIViewsA':ra['views'],'AIViewsB':rb['views'],'primaryDiagnosticCause':cause,'certainty':certainty,'preprocessingDefectEstablished':False})
csvwrite('baseline-abstention-causes.csv',causes)
# Fixed original published denominators reproduced, not recomputed on expanded data.
counts={a:sum(x['status']=='proposed'for g in baseline_rows for x in g['attributes']if x['key']==a)for a in ['cap.closure','cap.panel_count','cap.decoration.technique','cap.back.construction','cap.crown.profile','cap.visor.shape','cap.finish','cap.style']}
expected=[0,1,1,2,5,6,9,19];assert list(counts.values())==expected,counts
# One strict exact-agreement aggregate on the SAME controlled primary images. B gets extra photos; listed separately.
comparison=[]
for split in ['development','heldout']:
 for method in ['A','B','C','D','E']:
  rr=[r for r in rows if r['split']==split and r['method']==method and r['comparisonEligible']and r['photoIndex']==0 and r['attribute']in fi];scored=[r for r in rr if r['status']=='proposed'and r['consensusValue']];comparison.append({'split':split,'method':method,'products':len({r['product']for r in rr}),'fieldSlots':len(rr),'proposed':sum(r['status']=='proposed'for r in rr),'bothAIVisible':sum(r['bothVisible']for r in rr),'visibleProposed':sum(r['status']=='proposed'and r['bothVisible']for r in rr),'scoredProposals':len(scored),'exactAgreement':sum(r['exactAgreement']for r in scored),'incorrectVsAIConsensus':sum(r['incorrectAgainstAIConsensus']for r in rr),'unsupportedAgainstBothAI':sum(r['unsupportedAgainstBothAIReviews']for r in rr),'note':'B only true multiview products; do not compare its aggregate with the larger A/C cohort'})
csvwrite('method-comparison.csv',comparison)
summary={'products':len(products),'photos':sum(len(p['photos'])for p in products),'developmentProducts':60,'heldoutSourceGroups':48,'humanLabels':0,'AIFieldAssessments':2*126*44,'originalCountsOutOf57':counts,'baselineAbstentions':len(causes),'causeCounts':dict(collections.Counter(r['primaryDiagnosticCause']for r in causes)),'methodComparisons':comparison,'warning':'Exact agreement with independent AI labels is not human accuracy. Visibility is an AI proxy; no verified merchant variants, optical calibration or commercial representativeness.'};(R/'evaluation-summary.json').write_text(json.dumps(summary,indent=2)+'\n');print(json.dumps(summary,indent=2))
