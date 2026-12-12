"""Add cap fields to the existing evidence/observation/review contract; preserve saree definitions."""
from pathlib import Path
import json,copy
root=Path(__file__).resolve().parents[2];contracts=root/'lib/smart-capture/contracts'
old_taxonomy=json.loads((root/'lib/vision/category/taxonomies/cap.v1.json').read_text())
taxonomy=json.loads((root/'lib/vision/category/taxonomies/cap.v1.1.json').read_text())
old_by_id={a['id']:a for a in old_taxonomy['attributes']}
def write(path,data):path.write_text(json.dumps(data,indent=2)+'\n')
v=json.loads((contracts/'clothing-vocabulary.v1.json').read_text())
if 'cap' not in v['catalogue_kinds']:v['catalogue_kinds'].append('cap')
if 'cap' not in v['component_categories']:v['component_categories'].append('cap')
v['category_regions']['cap']=['front','rear','side','top','crown','visor','closure','decoration','interior']
def value_schema(a):
    values=a['permitted_values']
    if isinstance(values,list):s={'type':'string','enum':values}
    elif values['type']=='string':s={'type':'string','minLength':1,'maxLength':values['max_length']}
    elif values['type']=='composition':s={'$ref':'#/$defs/composition'}
    elif values['type'] in ['region_references','string_array']:s={'type':'array','items':{'type':'string','minLength':1,'maxLength':200},'minItems':1,'maxItems':24,'uniqueItems':True}
    else:s={'type':'object','minProperties':1} # Domain validator additionally validates calculated measurement structures.
    if a['selection']=='multiple' and not (isinstance(values,dict) and values['type']=='string_array'):
        s={'type':'array','items':s,'minItems':1,'maxItems':30,'uniqueItems':True}
    return s
for a in taxonomy['attributes']:
    v['attributes']=[x for x in v['attributes'] if x['key']!=a['id']]
    supplied=a['knowledge_kind']=='supplied'
    basis=['staff_observed','supplier_declared','manufacturer_declared','label_declared','merchandiser_tagged','legacy_imported']
    if not supplied:basis.insert(0,'visual_inference')
    value_type='enum_list' if a['selection']=='multiple' and isinstance(a['permitted_values'],list) else 'enum' if isinstance(a['permitted_values'],list) else {'string':'text','composition':'composition'}.get(a['permitted_values']['type'],'structured')
    v['attributes'].append({'key':a['id'],'label':a['name'],'value_type':value_type,
      'categories':['cap'],'region_kinds':None,'allowed_basis':basis,'priority':'optional','notes':a['definition'],'ownership':a['ownership'],
      **({'values':a['permitted_values']} if isinstance(a['permitted_values'],list) else {})})
write(contracts/'clothing-vocabulary.v1.json',v)

profile=json.loads((contracts/'clothing-profile.schema.json').read_text())
visual=json.loads((contracts/'visual-proposal.schema.json').read_text())
def add_enum_at(obj,key,values):
    if isinstance(obj,dict):
        for k,val in obj.items():
            if k==key and isinstance(val,dict) and 'enum' in val:
                for value in values:
                    if value not in val['enum']:val['enum'].append(value)
            else:add_enum_at(val,key,values)
    elif isinstance(obj,list):
        for x in obj:add_enum_at(x,key,values)
for doc in [profile,visual]:
    # Only extend category/region enumerations, never existing attribute values.
    for key in ['catalogue_kind','category']:add_enum_at(doc,key,['cap'])
    if doc is profile:
        add_enum_at(doc['$defs']['component']['properties']['region_slots'],'kind',v['category_regions']['cap'])
        roles=doc['$defs']['asset']['properties']['roles']['items']['enum']
        for role in ['side','rear','top','interior','detail']:
            if role not in roles:roles.append(role)
    base=doc['$defs']['observation_base']['properties']
    base['attribute_key']['enum']=list(dict.fromkeys(base['attribute_key']['enum']+[a['id'] for a in taxonomy['attributes']]))
    if doc is profile:
        base['classification']={'type':'object','properties':{
          'taxonomy_id':{'type':'string'},'taxonomy_version':{'type':'string'},'question_version':{'type':'string'},
          'knowledge_kind':{'enum':['observable','calculated','inferred','supplied']},'ownership':{'enum':['product','variant','photograph']},
          'confidence':{'type':['number','null'],'minimum':0,'maximum':1},'confidence_calibrated':{'const':False},
          'source_sha256s':{'type':'array','items':{'type':'string','pattern':'^[a-f0-9]{64}$'},'minItems':1},
          'view_labels_verified':{'type':'boolean'},'provider_request_ids':{'type':'array','items':{'type':'string'}},
          'status_reason':{'type':['string','null']},'source_derivations':{'type':'array','items':{'type':'object','properties':{'parent_sha256':{'type':'string','pattern':'^[a-f0-9]{64}$'},'derived_sha256':{'type':'string','pattern':'^[a-f0-9]{64}$'},'bbox':{'anyOf':[{'$ref':'#/$defs/bbox'},{'type':'null'}]},'recipe':{'type':'string'}},'required':['parent_sha256','derived_sha256','bbox','recipe'],'additionalProperties':False}}},
          'required':['taxonomy_id','taxonomy_version','question_version','knowledge_kind','ownership','confidence','confidence_calibrated','source_sha256s','view_labels_verified','provider_request_ids','status_reason'],'additionalProperties':False}
    # Replace only generated cap branches, leaving all earlier branches byte-semantically equivalent.
    options=doc['$defs']['observation']['oneOf']
    def branch_key(b):return b.get('allOf',[{},{}])[1].get('properties',{}).get('attribute_key',{}).get('const','')
    options[:]=[b for b in options if not branch_key(b).startswith('cap.')]
    for a in taxonomy['attributes']:
        if doc is visual and a['knowledge_kind']=='supplied':continue
        bases=next(x['allowed_basis'] for x in v['attributes'] if x['key']==a['id'])
        if doc is visual:
            # Provider proposals cannot establish supplied or measured facts.
            bases=['visual_inference'] if a['knowledge_kind']!='supplied' else []
        options.append({'allOf':[{'$ref':'#/$defs/observation_base'},{
            'properties':{'attribute_key':{'const':a['id']}},
            'if':{'properties':{'availability':{'const':'value'}}},
            'then':{'properties':{'value':({'anyOf':[value_schema(old_by_id[a['id']]),value_schema(a)]} if value_schema(old_by_id[a['id']])!=value_schema(a) else value_schema(a)),'basis':{'enum':bases},'evidence_ids':{'minItems':1}}},
            'else':{'properties':{'value':{'type':'null'},'basis':{'enum':['unestablished']}}}
        }]})
    # Review events and provider suggestions share the canonical attribute-key enum.
    add_enum_at(doc,'attribute_key',[a['id'] for a in taxonomy['attributes']])
write(contracts/'clothing-profile.schema.json',profile);write(contracts/'visual-proposal.schema.json',visual)
print('Extended shared cap vocabulary, observations, evidence and review schemas.')
