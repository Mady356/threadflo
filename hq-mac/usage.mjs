// CLI accounting is partial. No provider balance, invoice or billing inference.
export function usageReport(ledger){
 let usd=0,priced=0,input=0,output=0,tokens=0;
 for(const {usage:u} of ledger){
  if(Number.isFinite(u?.usd)&&u.usd>=0){usd+=u.usd;priced++}
  if([u?.input,u?.output].every(n=>Number.isSafeInteger(n)&&n>=0)){input+=u.input;output+=u.output;tokens++}
 }
 return ['Estimated compute value · '+(priced?'$'+usd.toFixed(4):'unavailable')+' · '+priced+'/'+ledger.length+' starts priced',
  'Reported tokens · '+(tokens?input+' in / '+output+' out':'unavailable')+' · '+tokens+'/'+ledger.length+' starts reporting',
  'Subscription allowance used · unknown. Additional charges · unverified. Check provider usage records.'].join('\n');
}

// What one HQ job used, for its receipt and one event: per task and per role
// (planner, builder, reviewer) the agent, its model when this Mac knows it, how
// many starts, wall seconds of the CLI processes, and the tokens the CLI reported.
// Tokens are null when no start of that row reported them: never guessed. `reported`
// says how many of the row's starts the token sums cover. A USD figure appears only
// where a CLI printed its own cost estimate for the start (Claude Code's
// total_cost_usd), and is named usdEstimate. No price is worked out here.
export const usageFormat='threadflo-hq-mac/usage/1';
export const usageRoles=['planner','builder','reviewer'];
export const usageTiers=['subscription','local','cloud-free'];
export const tierOf=provider=>provider==='cloud'?'cloud-free':provider==='local'?'local':'subscription';
const count=n=>Number.isSafeInteger(n)&&n>=0;
const seconds=e=>{
 const ms=[e.spawned,e.exited].every(Number.isFinite)?e.exited-e.spawned:[e.started,e.finished].every(Number.isFinite)?e.finished-e.started:0;
 return ms>0?ms/1000:0;
};
// groups and runs as objective.json keeps them. planning: {provider, seconds, usage?}
// for the one read-only planning start of a prose goal. models: {local?, cloud?}.
export function usageSummary({groups=[],runs=[],planning=null,models={}}={}){
 const rows=new Map();
 const add=(task,role,provider,entry)=>{
  if(typeof provider!=='string'||!/^[a-z]{1,16}$/.test(provider))return;
  const key=task+'|'+role+'|'+provider;
  const row=rows.get(key)||{task,role,provider,model:typeof models[provider]==='string'?models[provider].slice(0,96):null,tier:tierOf(provider),
   starts:0,seconds:0,input:null,output:null,reported:0};
  row.starts++;row.seconds+=seconds(entry);
  const u=entry.usage||{};
  if(count(u.input)&&count(u.output)){row.input=(row.input??0)+u.input;row.output=(row.output??0)+u.output;row.reported++}
  if(Number.isFinite(u.usd)&&u.usd>=0)row.usdEstimate=+((row.usdEstimate??0)+u.usd).toFixed(4);
  rows.set(key,row);
 };
 if(planning&&typeof planning.provider==='string')add(null,'planner',planning.provider,{started:0,finished:Math.max(0,Number(planning.seconds)||0)*1000,usage:planning.usage});
 for(const run of Array.isArray(runs)?runs:[]){
  const group=(Array.isArray(groups)?groups:[]).find(g=>g?.id===run?.id);
  for(const entry of Array.isArray(run?.ledger)?run.ledger:[]){
   if(!Number.isSafeInteger(entry?.task)||entry.task<1)continue;
   add((Number.isSafeInteger(group?.offset)?group.offset:0)+entry.task,entry.role==='build'?'builder':'reviewer',entry.provider,entry);
  }
 }
 if(!rows.size)return null;
 const order=r=>(r.task??0)*10+usageRoles.indexOf(r.role);
 // Bounded: four tasks, two roles and a planner need nine rows. Never more than sixteen.
 const list=[...rows.values()].sort((a,b)=>order(a)-order(b)).slice(0,16).map(r=>({...r,seconds:Math.round(r.seconds)}));
 const sum=key=>list.some(r=>r[key]!==null&&r[key]!==undefined)?list.reduce((n,r)=>n+(r[key]??0),0):null;
 const usd=sum('usdEstimate');
 return {format:usageFormat,
  totals:{starts:sum('starts'),seconds:sum('seconds'),input:sum('input'),output:sum('output'),reported:sum('reported'),...(usd===null?{}:{usdEstimate:+usd.toFixed(4)})},
  rows:list};
}
