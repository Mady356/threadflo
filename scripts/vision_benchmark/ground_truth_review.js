/* v4 extension of the existing canvas/server; no predictions populate labels. */
document.title='Threadflo · Human ground truth v4';
document.querySelector('header h1').textContent='Human ground truth · v4';
document.querySelector('header p').textContent='Ignore all written text. Confirm each label yourself. Same color does not imply the same textile.';
document.querySelector('section h2').nextElementSibling.textContent='Select an existing textile polygon below. Textile/ignore boundaries are frozen; only internal-region mode permits drawing or refining regions.';
regionLabels.decoration=state.design_vocab.region_type;
const aside=document.querySelector('aside');
const retained=new Set(['reviewer','kind','save']);
for(const child of [...aside.children])if(!retained.has(child.id)&&!['reviewer','kind'].includes(child.getAttribute('for')))child.hidden=true;
const panel=document.createElement('div');aside.insertBefore(panel,$('save'));
const nav=document.createElement('select');nav.setAttribute('aria-label','Review mode');
for(const [v,t] of [['grouping','1 · Physical grouping'],['design','2 · Surface design and color'],['regions','3 · Internal regions'],['usefulness','4 · Candidate usefulness'],['pairs','5 · Motif pairs']])nav.add(new Option(t,v));
document.querySelector('.toolbar').prepend(nav);
$('filter').hidden=true;
for(const id of ['ground','group','visibility']){$(id).hidden=true;document.querySelector(`label[for="${id}"]`).hidden=true;}
$('deleteSurface').hidden=true;$('textBox').hidden=true;$('clearBoxes').hidden=true;
const originalPointerDown=canvas.onpointerdown;
canvas.onpointerdown=e=>{if(nav.value==='regions'&&(mode==='draw'||surfaces[selected]?.region_kind==='decoration')){if(selected>=0)delete confirmations[surfaces[selected].surface_id+'|internal_region'];originalPointerDown(e);}};
const baseFiltered=filtered;
filtered=function(){
  const m=nav.value;items=state.assets.filter(r=>m==='grouping'?r.grouping_queue:m==='design'?r.design_surface_id:m==='regions'||m==='usefulness'?r.exhaustive_queue:state.motif_pairs.some(p=>p.left_image===r.source_image_id));
  index=Math.min(index,Math.max(0,items.length-1));show();
};
nav.onchange=()=>{if(dirty&&!confirm('Discard unsaved changes?')){nav.value=activeMode;return;}activeMode=nav.value;index=0;currentImage='';filtered();};
let activeMode='grouping',currentImage='',confirmations={},pairValues={},usefulness={},seen=false;
const fieldKeys=['motif_family','arrangement','density','relative_scale','ground_color_family','visibility'];
function el(tag,text,parent){const e=document.createElement(tag);if(text)e.textContent=text;if(parent)parent.append(e);return e;}
function field(parent,entity,key,label,values,value,set){
  const wrap=el('div','',parent),l=el('label',label,wrap),select=el('select','',l);
  select.add(new Option('Unreviewed',''));for(const v of values)select.add(new Option(v.replaceAll('_',' '),v));select.value=value??'';
  const confirmLabel=el('label','',wrap),check=el('input','',confirmLabel);check.type='checkbox';confirmLabel.append(document.createTextNode(' I confirm '+label));
  const token=entity+'|'+key;check.checked=!!confirmations[token];
  const saved=[...(review.label_events||[])].reverse().find(e=>e.entity_id===entity&&e.field===key);
  if(saved?.confirmed_by_human&&JSON.stringify(saved.value)===JSON.stringify(value))el('small','Saved human confirmation · '+saved.timestamp,wrap);
  check.onchange=()=>{if(check.checked){const current=select.value||null;confirmations[token]={entity_id:entity,field:key,value:current,confirmed_by_human:true};}else delete confirmations[token];dirty=true;};
  select.onchange=()=>{set(select.value||null);check.checked=false;delete confirmations[token];dirty=true;};
  return select;
}
function confirmValue(parent,entity,key,label,get){
  const l=el('label','',parent),c=el('input','',l);c.type='checkbox';l.append(document.createTextNode(label));const token=entity+'|'+key;c.checked=!!confirmations[token];
  c.onchange=()=>{if(c.checked)confirmations[token]={entity_id:entity,field:key,value:structuredClone(get()),confirmed_by_human:true};else delete confirmations[token];dirty=true;};
}
window.designPanel=()=>{
  if(!row)return;
  if(currentImage!==row.source_image_id){currentImage=row.source_image_id;confirmations={};pairValues=Object.fromEntries((review.motif_pair_reviews||[]).map(p=>[p.pair_id,{...p}]));usefulness=Object.fromEntries((review.region_usefulness||[]).map(r=>[r.region_id,r.rating]));seen=review.design_predictions_seen===true;}
  panel.replaceChildren();
  el('p','This photograph: '+(review.label_events||[]).filter(e=>e.confirmed_by_human).length+' confirmation events saved (history, not unique-label count).',panel);
  $('draw').hidden=$('finish').hidden=$('undo').hidden=$('regionKind').parentElement.hidden=nav.value!=='regions';
  if(nav.value==='regions'){$('regionKind').value='decoration';$('regionKind').onchange();$('regionKind').hidden=true;document.querySelector('label[for="regionKind"]').hidden=true;}
  $('surfaceFields').hidden=true;
  const buttons=[...$('surfaces').children];buttons.forEach((b,i)=>b.hidden=nav.value!=='regions'&&surfaces[i].region_kind==='decoration'||surfaces[i].region_kind==='ignore');
  el('p',`Mode: ${nav.selectedOptions[0].textContent}. ${row.benchmark_partition}. Saved label history is retained.`,panel);
  if(nav.value==='pairs'){renderPairs();return;}
  if(nav.value==='usefulness'){renderUsefulness();return;}
  if(selected<0){el('p','Select a textile polygon below the photograph.',panel);return;}
  const s=surfaces[selected],sid=s.surface_id;el('h2',sid,panel);
  if(nav.value==='regions'){
    $('regionKind').value='decoration';$('regionKind').onchange();$('regionKind').hidden=true;
    if(s.region_kind==='decoration'){
      const parents=surfaces.filter(x=>(x.region_kind||'textile')==='textile').map(x=>x.surface_id);
      const label=el('label','Parent textile',panel),sel=el('select','',label);sel.add(new Option('Choose parent',''));parents.forEach(v=>sel.add(new Option(v,v)));sel.value=s.parent_surface_id||'';
      sel.onchange=()=>{s.parent_surface_id=sel.value;s.legacy_partial_region=false;delete confirmations[sid+'|internal_region'];dirty=true;window.designPanel();};
      const type=el('label','Neutral region type',panel),typ=el('select','',type);state.design_vocab.region_type.forEach(v=>typ.add(new Option(v,v)));typ.value=s.region_label;
      typ.onchange=()=>{s.region_label=typ.value;delete confirmations[sid+'|internal_region'];dirty=true;window.designPanel();};
      confirmValue(panel,sid,'internal_region','I confirm this polygon, parent and visible region type',()=>({segmentation:s.segmentation,parent_surface_id:s.parent_surface_id,region_label:s.region_label}));
      const del=el('button','Remove this internal region',panel);del.onclick=()=>{surfaces.splice(selected,1);selected=-1;dirty=true;surfaceList();paint();};
    }else{
      const d=s.design_review||(s.design_review={});
      const x=field(panel,sid,'coverage_exhaustive','Exhaustive region coverage',['true','false'],String(d.coverage_exhaustive??false),v=>d.coverage_exhaustive=v==='true');
      // Boolean values are stored, never the select's string representation.
      x.parentElement.parentElement.querySelector('input').onchange=e=>{const key=sid+'|coverage_exhaustive';d.coverage_exhaustive=x.value==='true';if(e.target.checked)confirmations[key]={entity_id:sid,field:'coverage_exhaustive',value:d.coverage_exhaustive,confirmed_by_human:true};else delete confirmations[key];dirty=true;};
      el('p','Draw ALL meaningful internal regions and confirm each region before confirming exhaustive coverage. Existing partial polygons need parents and confirmation. Empty regions can be exhaustive only if genuinely none are meaningful.',panel);
    }return;
  }
  if(s.region_kind&&s.region_kind!=='textile')return;
  if(nav.value==='grouping'){
    field(panel,sid,'surface_group_id','Physical textile group',['textile_A','textile_B','textile_C',...new Set(surfaces.map(x=>x.surface_group_id).filter(x=>x&&!['textile_A','textile_B','textile_C'].includes(x)))],s.surface_group_id,v=>s.surface_group_id=v);
    el('p','Unreviewed/blank means uncertain. Assign the same ID only when patches clearly belong to one physical textile, never from color alone.',panel);return;
  }
  if(sid!==row.design_surface_id){el('p','This cohort selects '+row.design_surface_id+'. Select that polygon to label its design.',panel);return;}
  const d=s.design_review||(s.design_review={});
  for(const k of fieldKeys)field(panel,sid,k,k.replaceAll('_',' '),state.design_vocab[k],d[k],v=>d[k]=v);
  const shadeLabel=el('label','Optional display shade',panel),shade=el('input','',shadeLabel);shade.type='text';shade.maxLength=80;shade.value=d.display_shade||'';shade.oninput=()=>{d.display_shade=shade.value||null;delete confirmations[sid+'|display_shade'];dirty=true;};
  confirmValue(panel,sid,'display_shade','I confirm display shade',()=>d.display_shade??null);
  const accents=el('details','',panel);el('summary','Accent colors (none is allowed)',accents);
  for(const color of state.design_vocab.ground_color_family){const label=el('label','',accents),c=el('input','',label);c.type='checkbox';c.checked=(d.accent_color_families||[]).includes(color);label.append(document.createTextNode(color));c.onchange=()=>{const set=new Set(d.accent_color_families||[]);c.checked?set.add(color):set.delete(color);d.accent_color_families=[...set];delete confirmations[sid+'|accent_color_families'];dirty=true;};}
  confirmValue(panel,sid,'accent_color_families','I confirm the accent list (including no accents)',()=>{d.accent_color_families??=[];return d.accent_color_families;});
  for(const v of ['unknown','not_assessable']){const b=el('button',v.replaceAll('_',' '),panel);b.onclick=()=>{for(const k of fieldKeys){d[k]=v;delete confirmations[sid+'|'+k];}dirty=true;window.designPanel();};}
  el('p','Quick buttons enter drafts; each label still needs its own confirmation. Model predictions are hidden in this mode.',panel);
};
function renderPairs(){
  for(const p of state.motif_pairs.filter(p=>p.left_image===row.source_image_id)){
    const d=el('details','',panel);el('summary',`${p.left_surface} ↔ ${p.right_surface} · ${p.pair_id.slice(0,6)}`,d);
    const c=el('canvas','',d),other=new Image();other.onload=()=>{c.width=other.width;c.height=other.height;const cc=c.getContext('2d');cc.drawImage(other,0,0);const s=state.reviews[p.right_image]?.surfaces.find(x=>x.surface_id===p.right_surface);if(s){cc.strokeStyle='#ef1d9a';cc.lineWidth=4;cc.beginPath();s.segmentation.forEach(([x,y],i)=>i?cc.lineTo(x*c.width,y*c.height):cc.moveTo(x*c.width,y*c.height));cc.closePath();cc.stroke();}};other.src='/asset/'+p.right_image;
    field(d,p.pair_id,'pair_relation','Motif relation',state.design_vocab.pair_relation,pairValues[p.pair_id]?.relation,v=>{pairValues[p.pair_id]={pair_id:p.pair_id,relation:v};});
    el('p','Similarity and broad motif never establish product/design identity. Select the named left polygon below the main photo.',d);
  }
}
function renderUsefulness(){
  el('p','Separate model-review mode. Do not copy proposals into truth. Usefulness is not IoU; exhaustive labels are needed for precision/noise rates.',panel);
  const button=el('button','Reveal frozen candidate regions',panel),ratings=el('div','',panel);
  button.onclick=async()=>{const id=row.source_image_id;const response=await fetch('/design/'+id);if(!response.ok){status('Could not load predictions');return;}const data=await response.json();if(row.source_image_id!==id)return;seen=true;dirty=true;ratings.replaceChildren();
    for(const s of data.surfaces||[])for(const r of s.regions||[]){const b=el('button','Preview '+r.region_id,ratings);b.onclick=()=>{paint();ctx.fillStyle='#ffad0066';for(const [y,x1,x2] of r.mask.runs)ctx.fillRect(x1,y,x2-x1+1,1);};field(ratings,r.region_id,'usefulness',r.region_id,state.design_vocab.usefulness,usefulness[r.region_id],v=>{if(v)usefulness[r.region_id]=v;else delete usefulness[r.region_id];});}
  };
}
window.designCollect=value=>{
  value.review_version=review.review_version||0;
  value.label_confirmations=Object.values(confirmations);
  value.motif_pair_reviews=Object.values(pairValues).filter(p=>p.relation);
  value.region_usefulness=Object.entries(usefulness).map(([region_id,rating])=>({region_id,rating}));
  value.design_predictions_seen=seen;
};
window.designSaved=()=>{confirmations={};window.designPanel();};
