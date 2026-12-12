"""Build the proposed, reviewable taxonomy. No catalogue, inference or network writes."""
from pathlib import Path
import json

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'lib/vision/category/taxonomies'
SOURCES=[
 'https://www.urbanmonkey.com/en-us/collections/collab-caps',
 'https://www.urbanmonkey.com/collections/snapback-caps/products/metal-head-trucker',
 'https://www.neweracap.com.sg/pages/silhouette-guide-find-your-fit',
 'https://shop.thesouledstore.com/en-us/collections/caps',
 'https://www.bonkerscorner.com/collections/caps',
]
attributes=[]
def field(key,name,definition,values,views,owner='product',kind='observable',multiple=False,region=None,use='Assortment and reviewed product filtering',sources=None,aliases=None):
    attributes.append(dict(id=key,name=name,definition=definition,classification_criteria=definition,
        permitted_values=values,selection='multiple' if multiple else 'single',categories=['headwear.cap'],
        photographic_views=views,view_requirement='any listed view with the specified feature actually visible; a view label alone does not prove visibility',
        evidence_sources=sources or (['merchant_record','supplier_record','integration_record','physical_inspection'] if kind=='supplied' else ['photograph']),
        ownership=owner,knowledge_kind=kind,region=region,aliases=aliases or [],unknown_policy='Do not default. Record unknown for missing information, insufficient_evidence for obscured/inadequate views, not_applicable only when established; retain conflicting observations.',
        downstream_use=use,review_required=True))

# Independent construction axes; marketing names are aliases, not identity.
field('cap.headwear_type','Headwear type','Distinguish a brimmed cap from a bucket, visor, beanie or other headwear.', ['baseball_cap','bucket_hat','visor','beanie','flat_cap','other'],['front','side'])
field('cap.style','Style associations','Visual style associations may coexist. Dad describes a soft low silhouette; trucker requires visible mesh. Snapback and fitted are not styles here.', ['classic_baseball','dad','trucker','camper','cycling','military','sport','fashion','other'],['front','side','rear'],multiple=True)
field('cap.crown.structure','Crown structure','Apparent support of the crown; do not claim a particular internal stiffener.', ['structured','unstructured','partly_structured'],['front','side'],region='crown')
field('cap.crown.profile','Crown height','Relative apparent low, medium or high crown in a usable side view; not a centimetre measurement.', ['low','mid','high'],['side'],region='crown')
field('cap.crown.shape','Crown shape','Describe the visible crown profile independently of closure.', ['rounded','boxy','pinched_front','dome','other'],['front','side'],region='crown')
field('cap.panel_count','Panel count','Count the complete construction seams only when the crown is sufficiently exposed; do not infer six from a front seam.', ['4','5','6','7','8','other'],['top','rear'],region='crown',aliases=['panels'])
field('cap.visor.shape','Brim shape','Visible curvature of the brim; manufacturing pre-curving cannot be established from appearance.', ['flat','curved','short_bill','none','other'],['side'],region='visor',aliases=['brim_shape','bill_shape'])
field('cap.visor.length','Relative brim length','Apparent short, regular or long brim relative to the crown; physical length requires measurement.', ['short','regular','long'],['side'],region='visor')
field('cap.back.construction','Back construction','Describe the photographed rear independently of the closure hardware.', ['closed_fabric','open_fabric','mesh','mixed','other'],['rear','side'],region='rear')
field('cap.closure','Closure mechanism','Use the visible adjustment mechanism. A strap can also have a buckle; record compatible mechanisms separately.', ['plastic_snap','fabric_strap','metal_buckle','hook_and_loop','elastic','drawcord','zip','closed_no_adjuster','other'],['rear'],multiple=True,region='closure',aliases=['snapback','strapback','velcro'])
field('cap.eyelets','Eyelets','Visible ventilation construction; unseen panels do not establish absence.', ['embroidered','metal','perforations','none_visible','other'],['top','side','detail'],multiple=True,region='crown')
field('cap.top_button','Top button','A top button is visibly present or the complete exposed top visibly lacks it.', ['present','absent'],['top'],region='crown')
field('cap.construction.details','Construction details','Visible additional physical construction features; none on one side says nothing about hidden sides.', ['piping','contrast_stitching','quilted','rope_trim','ear_flaps','pocket','reflective_trim','other'],['front','side','rear','detail'],multiple=True)
field('cap.sweatband','Sweatband appearance','Visible internal sweatband appearance only; technical absorbency needs supplied evidence.', ['fabric','mesh','padded','other'],['interior'],region='interior')

COLOURS=['black','white','grey','ivory','beige','brown','red','maroon','orange','yellow','green','olive','teal','blue','navy','purple','pink','multicolour','other']
for part,views in [('primary',['front','side','rear']),('secondary',['front','side','rear']),('crown',['front','side','rear']),('visor',['side','front']),('artwork',['front','rear','side','detail'])]:
    field('cap.colour.'+part,part.title()+' photographic colour','Apparent '+part+' colour in this photograph under its lighting. It is not a calibrated fabric or official colourway name.',COLOURS,views,'photograph',region=None if part in ['primary','secondary'] else ('decoration' if part=='artwork' else part))
field('cap.colour.distribution','Colour distribution','Visible spatial distribution of colours; do not infer hidden panels.', ['solid_field','two_tone','colour_blocked','gradient','multicolour_pattern','other'],['front','side','rear'],'photograph')
field('cap.colour.contrast','Colour contrast','Relative observed contrast between visible components and decoration.', ['low','medium','high'],['front','side','detail'],'photograph','calculated')
field('cap.colour.saturation','Colour saturation','Photographic saturation, not permanent product dye saturation.', ['muted','medium','vivid'],['front','side'],'photograph','calculated')
field('cap.colour.palette','Measured palette','Measured photographic sRGB/CIELAB palette with method, image/region and proportions; never physical calibration.',{'type':'palette','space':'CIELAB_D65_sRGB','max_colours':8},['front','side','rear','detail'],'photograph','calculated')
field('cap.pattern','Surface patterns','Patterns can coexist on independent panels or decorations; a solid field can have a patterned brim.', ['solid','camouflage','stripes','checks','floral','animal','geometric','all_over_graphic','other'],['front','side','rear'],multiple=True)
field('cap.texture','Surface texture appearance','Describe what the surface resembles, without inferring fibre composition.', ['smooth','twill_like','ribbed','corduroy_like','denim_like','mesh','knit_like','suede_like','fleece_like','other'],['detail','side','front'],multiple=True)
field('cap.finish','Visible finish','Visible appearance only; washed/faded/distressed effects are not proof of a manufacturing process or damage history.', ['washed_look','faded_look','distressed','frayed','acid_wash_look','coated_look','plain','other'],['front','side','detail'],multiple=True)

field('cap.decoration.presence','Decoration visible','Presence or absence only on a photographed, exposed region. Plain front never means plain back.', ['present','absent_on_visible_region'],['front','rear','side','detail'],'photograph',region='decoration')
field('cap.decoration.type','Decoration forms','Independent decorations can combine text, emblems and graphics. Repeat per logical decoration region.', ['wordmark','letter','emblem','illustration','photograph_print','abstract','character','number','badge','other'],['front','rear','side','detail'],multiple=True,region='decoration')
field('cap.decoration.technique','Decoration technique appearance','Visible evidence of technique on one decoration; small listing images cannot reliably distinguish flat from raised stitching.', ['flat_embroidery','raised_embroidery','print','woven_patch','embroidered_patch','leather_like_patch','rubber_like_patch','metal_badge','applique','rhinestones','other'],['detail'],multiple=True,region='decoration')
field('cap.decoration.placement','Decoration placement','Record each independent visible placement, using wearer left/right only when orientation is established.', ['front','rear','left_side','right_side','visor_top','visor_under','top','all_over','other'],['front','rear','side','top','detail'],multiple=True,region='decoration')
field('cap.decoration.coverage','Relative decoration coverage','Fraction of the visible target region occupied by the decoration, not an unseen full-product area.', ['small','medium','large','all_over'],['front','rear','side','detail'],'photograph','calculated',region='decoration')
field('cap.decoration.typography','Typography appearance','Compatible type treatments may coexist within one visible decoration.', ['serif','sans_serif','script','blackletter','handwritten','block','other'],['front','rear','side','detail'],multiple=True,region='decoration')
field('cap.decoration.visible_text','Visible text transcription','Verbatim visible text with obscured characters marked unresolved; never infer from title or brand. Jev Choice cannot supply free-text OCR.',{'type':'string','max_length':300},['front','rear','side','detail'],'photograph',region='decoration',use='Reviewed search, accessibility and creative claims')
field('cap.decoration.text_treatment','Text treatment','Visible orientation, layering and finishing of text.', ['arched','straight','stacked','outline','filled','shadow','gradient','distressed','other'],['front','rear','side','detail'],multiple=True,region='decoration')
field('cap.decoration.composition','Composition','Arrangement of elements within the photographed region.', ['centered','offset','symmetrical','asymmetrical','scattered','layered','all_over','other'],['front','rear','side','detail'],multiple=True,region='decoration')
field('cap.decoration.complexity','Visual complexity','Descriptive complexity of one decoration; subjective, requires review.', ['minimal','moderate','complex'],['front','rear','side','detail'],kind='inferred',region='decoration')
field('cap.decoration.theme','Artwork subjects and themes','Visible subject matter, not proof of brand licence, wearer preference or demographic identity.', ['sports','music','nature','animals','travel','automotive','political','slogan','abstract','pop_culture','heritage','other'],['front','rear','side','detail'],kind='inferred',multiple=True,region='decoration')
field('cap.decoration.branding_prominence','Apparent branding prominence','Visual prominence of brand-like text or symbols, without authenticating a brand.', ['none_visible','subtle','moderate','prominent'],['front','rear','side'],'photograph','inferred',region='decoration')
field('cap.decoration.instances','Independent decoration regions','List each visible decoration with its own region ID, evidence and attributes; never collapse distinct artworks into one winner.',{'type':'region_references','max_instances':24},['front','rear','side','top','detail'],'photograph')

field('cap.aesthetic.styles','Aesthetic styles','Subjective associations; compatible styles can coexist and merchant terminology may differ.', ['minimal','streetwear','vintage','sport','outdoor','workwear','preppy','playful','statement','other'],['front','side'],kind='inferred',multiple=True)
field('cap.aesthetic.mood','Visual mood','Subjective appearance, not wearer emotion or purchase intent.', ['quiet','bold','playful','rugged','technical','nostalgic','other'],['front','side'],kind='inferred',multiple=True)
field('cap.aesthetic.design_language','Design language','Visual design associations, never an identity or authenticity assertion.', ['typographic','graphic','heritage','technical','organic','geometric','other'],['front','side'],kind='inferred',multiple=True)
field('cap.aesthetic.density','Visual density','Descriptive visible ornament density; hidden surfaces remain unknown.', ['sparse','medium','dense'],['front','side'],'photograph','inferred')
field('cap.aesthetic.styling','Styling associations','Optional merchandising suggestions, not gender, age, ethnicity or demographic inference.', ['casual','athletic','outdoor','occasion','workwear','other'],['front','side'],kind='inferred',multiple=True)

for key,name,definition,values,owner in [
 ('material.composition','Material composition','Exact fibre percentages require a label, supplier, integration or physical test.',{'type':'composition','sum_max':100},'product'),
 ('material.name','Material name','Authoritative commercial fabric name; texture appearance is a different attribute.',{'type':'string','max_length':200},'product'),
 ('size.label','Size label','Supplied sellable size label, not a visual estimate.',{'type':'string','max_length':100},'variant'),
 ('fit','Fit specification','Supplied adjustable/stretch/fitted specification. Closure appearance does not establish fit.', ['adjustable','stretch_fit','fitted','other'],'variant'),
 ('head_circumference_cm','Head circumference','Supplied or physically measured compatible head circumference/range, in cm.',{'type':'number_range','unit':'cm'},'variant'),
 ('brand','Brand','Verified commercial brand record; visible logo text does not establish authenticity.',{'type':'string','max_length':200},'product'),
 ('collection','Collection','Supplier or brand collection, including proprietary New Era silhouette names.',{'type':'string','max_length':200},'product'),
 ('manufacturer','Manufacturer','Verified manufacturing party from commercial source records.',{'type':'string','max_length':200},'product'),
 ('country_of_origin','Country of origin','Declared manufacturing origin, never inferred from artwork or language.',{'type':'string','max_length':100},'product'),
 ('official_colourway','Official colourway','Supplier-defined colourway, separate from photographic colour.',{'type':'string','max_length':200},'variant'),
 ('performance','Performance claims','Documented claims such as UV protection, water resistance or wicking. Visible mesh alone proves none.', ['uv_protection','water_resistant','waterproof','moisture_wicking','breathable_claim','reflective_certified','other'],'product'),
 ('care','Care instructions','Label or supplier care instructions, never inferred from visible fabric.',{'type':'string','max_length':1000},'product'),
 ('dimensions_cm','Product dimensions','Actual brim/crown measurements with units and measurement provenance.',{'type':'measurements','unit':'cm'},'variant'),
 ('certifications','Certifications','Documented certifications, not inferred from a symbol.',{'type':'string_array'},'product'),
]:field('cap.'+key,name,definition,values,[],owner,'supplied',multiple=key in ['performance','certifications'])

doc=dict(schema='threadflo.attribute-taxonomy.v1',id='headwear.cap',version='1.0.0',status='proposed_research',
    supersedes='cap-v0@0.1.0 (retained unchanged)',categories=['headwear.cap'],
    category_attribute_schema='headwear.cap.v1',sources=SOURCES,
    aliases={'dad_hat':'cap.style:dad','snapback':'cap.closure:plastic_snap','strapback':'cap.closure:fabric_strap'},
    merchant_alias_policy='Tenant-scoped aliases map to stable IDs. Preserve original wording. Ambiguous aliases require review; never rewrite global IDs or historical versions.',
    version_policy='Published versions are immutable. Additions/alias changes require a new version; breaking value semantics require a major version. Cache keys pin full taxonomy and question hashes.',
    excluded_claims=['brand_authenticity','licence_authenticity','wearer_demographics'],attributes=attributes)
OUT.mkdir(parents=True,exist_ok=True)
(OUT/'cap.v1.json').write_text(json.dumps(doc,indent=2)+'\n')
md=['# Proposed cap taxonomy 1.0.0','',str(len(attributes))+' independent attributes. Public research, not Palitu ground truth. Complete definitions, values, evidence rules, ownership and downstream uses are in `lib/vision/category/taxonomies/cap.v1.json`.','',
    'Snapback, mesh, panel count, brim and decoration are independent axes. Multiple decorations require separate region evidence. Commercial facts remain supplied; aesthetic associations remain inferred. Unknown, insufficient evidence and inapplicability are distinct.','']
for a in attributes:
    md += ['## '+a['id']+' — '+a['name'],'',a['definition'],'',
      'Values: '+json.dumps(a['permitted_values'])+'. Selection: '+a['selection']+'.',
      'Ownership: '+a['ownership']+'. Kind: '+a['knowledge_kind']+'. Sources: '+', '.join(a['evidence_sources'])+'.',
      'Views: '+(', '.join(a['photographic_views']) or 'No photograph can establish this value')+'.',
      a['unknown_policy'],'Business use: '+a['downstream_use']+'.','']
(ROOT/'docs/vision/classification/TAXONOMY.md').write_text('\n'.join(md))
print(json.dumps({'attributes':len(attributes),'version':doc['version']}))
