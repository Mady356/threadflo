/* Extension of the existing polygon review, not a second annotation platform. */
document.querySelector('header h1').textContent='Visual design review · v3';
document.title='Threadflo · Visual design review v3';
document.querySelector('header p').textContent='Group physical textiles first. Label visible appearance only; ignore written text. New labels require separate human confirmation.';
regionLabels.decoration=state.design_vocab.region_type;
$('complete').parentElement.nextElementSibling.textContent='Existing mask adjudication is separate from new design labels. Confirm design labels and exhaustive coverage per textile below. Candidate proposals stay hidden until requested.';
const designFields=document.createElement('div');$('surfaceFields').append(designFields);
const extra=document.createElement('section');extra.style.padding='0';document.querySelector('aside').append(extra);
let designImage='',candidateData=null,candidateShown=false,usefulness={},pairValues={};
function designSelect(parent,label,values,value,change){
  const l=document.createElement('label');l.textContent=label;const e=document.createElement('select');e.add(new Option('Unreviewed',''));
  values.forEach(v=>e.add(new Option(v.replaceAll('_',' '),v)));e.value=value||'';e.onchange=()=>{change(e.value||null);dirty=true;};l.append(e);parent.append(l);return e;
}
function designCheck(parent,label,value,change){const l=document.createElement('label'),e=document.createElement('input');e.type='checkbox';e.checked=!!value;e.onchange=()=>{change(e.checked);dirty=true;};l.append(e,document.createTextNode(' '+label));parent.append(l);}
window.designPanel=()=>{
  if(!row)return;
  if(designImage!==row.source_image_id){
    designImage=row.source_image_id;candidateData=null;candidateShown=false;usefulness=Object.fromEntries((review.region_usefulness||[]).map(x=>[x.region_id,x.rating]));pairValues=Object.fromEntries((review.motif_pair_reviews||[]).map(x=>[x.pair_id,{...x}]));
    extra.replaceChildren();const h=document.createElement('h2');h.textContent=row.exhaustive_queue?'Exhaustive-region subset':'Design label subset';extra.append(h);
    const hint=document.createElement('p');hint.className='hint';hint.textContent='For exhaustive review, outline ALL meaningful internal regions, assign each a parent textile, then confirm exhaustive coverage on that textile. Legacy v2 decoration polygons are partial context until a parent is assigned. Blank fields stay unassessed.';extra.append(hint);
    const reveal=document.createElement('button');reveal.textContent='Show candidate regions for usefulness review';extra.append(reveal);
    const ratings=document.createElement('div');extra.append(ratings);
    reveal.onclick=async()=>{
      const id=row.source_image_id;const response=await fetch('/design/'+id);if(!response.ok){status('Unable to load candidates');return;}const data=await response.json();if(row.source_image_id!==id)return;
      candidateData=data;candidateShown=true;ratings.replaceChildren();
      for(const s of data.surfaces){for(const r of s.regions){
        const preview=document.createElement('button');preview.textContent='Preview '+r.region_id;preview.onclick=()=>{paint();ctx.fillStyle='#ffad0066';for(const [y,x1,x2] of r.mask.runs)ctx.fillRect(x1,y,x2-x1+1,1);};ratings.append(preview);
        designSelect(ratings,r.region_id,state.design_vocab.usefulness,usefulness[r.region_id],v=>{if(v)usefulness[r.region_id]=v;else delete usefulness[r.region_id];});
      }}
      const n=document.createElement('p');n.className='hint';n.textContent='Candidate viewing is recorded. Do not copy a candidate into ground truth solely because the model proposed it.';ratings.append(n);
    };
    const pairs=state.motif_pairs.filter(p=>p.left_image===row.source_image_id);
    if(pairs.length){const title=document.createElement('h2');title.textContent='Motif similarity pairs · not design identity';extra.append(title);}
    for(const p of pairs){
      const d=document.createElement('details'),sum=document.createElement('summary');sum.textContent=`Pair ${p.pair_id.slice(0,6)} · ${p.left_surface} ↔ ${p.right_surface}`;d.append(sum);extra.append(d);
      const note=document.createElement('p');note.textContent='Compare the named textile patches, not written labels. Same motif does not mean same product.';d.append(note);
      const c=document.createElement('canvas');c.style.width='100%';d.append(c);const other=new Image();other.onload=()=>{c.width=other.width;c.height=other.height;const cc=c.getContext('2d');cc.drawImage(other,0,0);const right=state.reviews[p.right_image]?.surfaces?.find(s=>s.surface_id===p.right_surface);if(right){cc.strokeStyle='#ff1493';cc.lineWidth=3;cc.beginPath();right.segmentation.forEach(([x,y],i)=>i?cc.lineTo(x*c.width,y*c.height):cc.moveTo(x*c.width,y*c.height));cc.closePath();cc.stroke();}};other.src='/asset/'+p.right_image;
      designSelect(d,'Broad motif relation',state.design_vocab.pair_relation,pairValues[p.pair_id]?.relation,v=>{pairValues[p.pair_id]={...(pairValues[p.pair_id]||{}),pair_id:p.pair_id,relation:v};});
      designSelect(d,'Optional visual similarity',['yes','no'],pairValues[p.pair_id]?.visually_similar===true?'yes':pairValues[p.pair_id]?.visually_similar===false?'no':'',v=>{pairValues[p.pair_id]={...(pairValues[p.pair_id]||{}),pair_id:p.pair_id,visually_similar:v===null?null:v==='yes'};});
    }
    const save=document.createElement('button');save.textContent='Save design review locally';save.className='primary';save.onclick=()=>$('save').click();extra.append(save);
  }
  designFields.replaceChildren();if(selected<0)return;const s=surfaces[selected];
  if(s.region_kind==='decoration'){
    designSelect(designFields,'Parent textile surface',surfaces.filter(x=>(x.region_kind||'textile')==='textile').map(x=>x.surface_id),s.parent_surface_id,v=>{s.parent_surface_id=v;if(v)s.legacy_partial_region=false;});
    designSelect(designFields,'Neutral internal region type',state.design_vocab.region_type,s.region_label,v=>s.region_label=v);
    return;
  }
  if(s.region_kind&&s.region_kind!=='textile')return;
  const d=s.design_review||(s.design_review={});
  for(const key of ['motif_family','arrangement','density','relative_scale','visibility','ground_color_family'])designSelect(designFields,key.replaceAll('_',' '),state.design_vocab[key],d[key],v=>d[key]=v);
  const label=document.createElement('label');label.textContent='Optional display shade';const input=document.createElement('input');input.type='text';input.maxLength=80;input.value=d.display_shade||'';input.oninput=()=>{d.display_shade=input.value||null;dirty=true;};label.append(input);designFields.append(label);
  const accents=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Accent color families';accents.append(summary);designFields.append(accents);
  for(const color of state.design_vocab.ground_color_family.filter(c=>!['unknown','not_assessable'].includes(c)))designCheck(accents,color,(d.accent_color_families||[]).includes(color),checked=>{const set=new Set(d.accent_color_families||[]);checked?set.add(color):set.delete(color);d.accent_color_families=[...set];});
  designCheck(designFields,'I verified these new design/color labels (not merely the existing mask)',d.human_verified,v=>d.human_verified=v);
  designCheck(designFields,'ALL meaningful internal regions of this textile are annotated',d.coverage_exhaustive,v=>d.coverage_exhaustive=v);
};
window.designCollect=value=>{
  value.region_usefulness=Object.entries(usefulness).map(([region_id,rating])=>({region_id,rating}));
  value.motif_pair_reviews=Object.values(pairValues).filter(x=>x.relation);
  value.design_predictions_seen=candidateShown||review.design_predictions_seen===true;
};
