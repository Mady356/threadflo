"""Visual-only vocabulary and review contract; never product truth."""
import math
from .core import FAILURES

VOCAB={
 'motif_family':['plain','floral_like','leaf_like','geometric','dot_like','stripe_like','check_like','paisley_like','figurative','abstract','mixed','unknown','not_assessable'],
 'arrangement':['none','isolated','scattered','regular_repeat','staggered_repeat','dense_repeat','all_over','border_concentrated','central_focal','mixed','unknown','not_assessable'],
 'density':['sparse','medium','dense','unknown','not_assessable'],
 'relative_scale':['small','medium','large','unknown','not_assessable'],
 'visibility':['good','partial','poor','unknown','not_assessable'],
 'ground_color_family':['red','pink','purple','blue','teal','green','yellow','orange','brown','cream','white','grey','black','unknown','not_assessable'],
 'region_type':['plain_field','repeated_motif_field','dense_decorative_region','edge_band','curved_band','focal_region','transition_region','mixed_region','unknown_region'],
 'usefulness':['USEFUL','PARTIAL','NOISY','USELESS'],
 'pair_relation':['same_family','different_family','unknown'],
}
DESIGN_FAILURES=FAILURES+['GROUND_COLOR_WRONG','ACCENT_COLOR_WRONG','GROUND_ACCENT_CONFUSED','MOTIF_FAMILY_WRONG','MOTIF_MISSED','MOTIF_OVERSEGMENTED','ARRANGEMENT_WRONG','DENSITY_WRONG','SCALE_WRONG','INTERNAL_REGION_MISSED','INTERNAL_REGION_MERGED','INTERNAL_REGION_FRAGMENTED','DECORATION_BACKGROUND_CONFUSION']
# Explicit semantic normalization of pre-existing human color labels. Compound
# labels are deliberately absent: they do not identify a unique ground color.
COLOR_TRUTH={**{x:x for x in VOCAB['ground_color_family'] if x not in ('unknown','not_assessable')},
 'magenta':'pink','mint':'green','pale_pink':'pink','rose':'pink','silver_grey':'grey',
 'navy':'blue','rust_red':'red','peach':'orange','mustard':'yellow','pale_green':'green',
 'ivory':'cream','pale_blue':'blue','burgundy':'red','olive':'green','aqua':'teal'}
PUBLIC_MAP={'floral_like':'floral_like','geometric':'geometric','dotted':'dot_like','striped':'stripe_like','checked':'check_like','plaid':'check_like'}

def validate_design(review,row,prediction=None,pairs=()):
    """Called in addition to the existing polygon/security validation."""
    surfaces=review.get('surfaces',[]);textiles={s['surface_id'] for s in surfaces if s.get('region_kind','textile')=='textile'}
    region_ids={r['region_id'] for s in (prediction or {}).get('surfaces',[]) for r in s['regions']}
    for s in surfaces:
        d=s.get('design_review',{})
        if not isinstance(d,dict):raise ValueError('Invalid design review')
        for key in ('motif_family','arrangement','density','relative_scale','visibility','ground_color_family'):
            if d.get(key) is not None and d[key] not in VOCAB[key]:raise ValueError('Invalid '+key)
        if any(c not in VOCAB['ground_color_family'] for c in d.get('accent_color_families',[])):raise ValueError('Invalid accent family')
        if len(str(d.get('display_shade','')))>80:raise ValueError('Shade too long')
        for key in ('human_verified','coverage_exhaustive'):
            if not isinstance(d.get(key,False),bool):raise ValueError('Expected boolean '+key)
        if d.get('human_verified') and review.get('reviewer_kind')!='human':raise ValueError('Assistant labels cannot be human verified')
        if d.get('coverage_exhaustive') and not d.get('human_verified'):raise ValueError('Exhaustive coverage requires explicit human confirmation')
        if s.get('region_kind')=='decoration':
            if not s.get('legacy_partial_region') and s.get('parent_surface_id') not in textiles:raise ValueError('Internal region requires a textile parent')
            if s.get('region_label') not in VOCAB['region_type']:raise ValueError('Invalid visual region type')
    for rating in review.get('region_usefulness',[]):
        if rating.get('region_id') not in region_ids or rating.get('rating') not in VOCAB['usefulness']:raise ValueError('Unknown candidate region or rating')
    valid_pairs={p['pair_id'] for p in pairs if p['left_image']==row['source_image_id']}
    for p in review.get('motif_pair_reviews',[]):
        if p.get('pair_id') not in valid_pairs or p.get('relation') not in VOCAB['pair_relation']:raise ValueError('Invalid motif pair')
        if p.get('visually_similar') is not None and not isinstance(p['visually_similar'],bool):raise ValueError('Invalid visual similarity')
    if any(s.get('design_review',{}).get('coverage_exhaustive') for s in surfaces):
        if any(s.get('region_kind')=='decoration' and (s.get('legacy_partial_region') or s.get('parent_surface_id') not in textiles) for s in surfaces):
            raise ValueError('Assign and confirm parents for all legacy regions before declaring exhaustive coverage')
    return review

def passport_suggestions(surface,reviewed=None,declared=None):
    """Pure preview. No database/queue imports, writes, or canonical truth mutation."""
    color=surface['colors']['ground_family'];family=surface['motif']['motif_family']
    observed={'colors':color if color!='unknown' else None,'pattern':family if family!='unknown' else None,'category':None}
    output={}
    for key,value in observed.items():
        if reviewed and reviewed.get(key) is not None:output[key]={'value':reviewed[key],'source':'reviewed'}
        elif declared and declared.get(key) is not None:output[key]={'value':declared[key],'source':'trusted_declared'}
        else:output[key]={'value':value,'source':'visual_suggestion','status':'UNREVIEWED'}
    return {'values':output,'raw_visual_candidate':observed,'production_write':False}
