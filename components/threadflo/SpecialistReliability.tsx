'use client';
import {useEffect,useState} from 'react';
type Score={n:number;precision:number|null;recall:number|null;macroF1:number|null;coverage:number;abstention:number};
type Experiment={version:string;report:{labels?:Record<string,number>;status?:string;results?:Array<{attribute:string;version:string;heldout:{qwen:Score;specialist:Score;combined:Score}}>}};
const percent=(n:number|null|undefined)=>n==null?'Not measured':`${(100*n).toFixed(1)}%`;
export function SpecialistReliability(){
 const [reports,setReports]=useState<Experiment[]>([]);const [note,setNote]=useState('Loading experiment results…');
 useEffect(()=>{const abort=new AbortController();fetch('/api/intelligence/improvement',{signal:abort.signal}).then(async r=>{if(!r.ok)throw Error('Owner/admin access is required for internal experiments.');return r.json();}).then(r=>{setReports(r.reports||[]);setNote(r.note||'');}).catch(e=>{if(e.name!=='AbortError')setNote(e.message);});return()=>abort.abort();},[]);
 return <section className="tf-card tf-stack" aria-label="Specialist model comparison"><h2>Model improvement</h2><p>Current baseline: Qwen2-VL-2B</p><p className="tf-cap">{note} Human-reviewed facts always take precedence.</p>
 {!reports.some(r=>r.report.results?.length)?<p>Specialist and combined results: Not measured. Insufficient verified training data until the data gates pass.</p>:null}
 {reports.map(r=><div key={r.version}><h3>{r.version}</h3>{r.report.status?<p>{r.report.status.replaceAll('_',' ')}</p>:null}{r.report.results?.map(candidate=><div key={candidate.version}><h3>{candidate.attribute} · candidate {candidate.version}</h3><p>Labeled examples: {r.report.labels?.[candidate.attribute]??'Not reported'}</p><div style={{overflowX:'auto'}}><table><thead><tr><th>System</th><th>Held out</th><th>Precision</th><th>Recall</th><th>Macro F1</th><th>Coverage</th><th>Abstention</th></tr></thead><tbody>{(['qwen','specialist','combined'] as const).map(system=>{const s=candidate.heldout[system];return <tr key={system}><th>{system}</th><td>{s.n}</td><td>{percent(s.precision)}</td><td>{percent(s.recall)}</td><td>{percent(s.macroF1)}</td><td>{percent(s.coverage)}</td><td>{percent(s.abstention)}</td></tr>;})}</tbody></table></div></div>)}</div>)}
 </section>;
}
