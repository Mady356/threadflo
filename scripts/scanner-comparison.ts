/** Read-only aggregation of operator-reviewed A/B/C trials. Never calls a provider. */
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const metrics=['clippedContent','manualCornerAdjustments','retakes','falseCaptures','duplicateCaptures','fieldErrors','missingRows','duplicateRows','supplierSelectionErrors','correctlyUnresolved','inventedValues','correctionMs','uploadMs','queueMs','processingMs','totalMs','providerCalls','providerCost'] as const;
type Trial={documentId:string;variant:'A'|'B'|'C'|'PDF';sourcePath:string;sourceSha256:string;groundTruthReviewed:boolean;extractionVersion:string;modelSettings:string;schemaVersion:string;validationVersion:string;runId:string;metrics:Record<string,number|null>};
export async function compare(trials:Trial[]){
 const identities=new Set<string>();const settings=new Map<string,string>();
 for(const t of trials){
  assert(t.documentId&&['A','B','C','PDF'].includes(t.variant)&&t.groundTruthReviewed,'Only identified, reviewed trials are accepted');
  assert(t.extractionVersion&&t.modelSettings&&t.schemaVersion&&t.validationVersion&&t.runId,'Record all versions and every run');
  const identity=`${t.documentId}:${t.variant}:${t.runId}`;assert(!identities.has(identity),'Duplicate run');identities.add(identity);
  assert.equal(createHash('sha256').update(await readFile(t.sourcePath)).digest('hex'),t.sourceSha256,'Source checksum mismatch');
  const version=JSON.stringify([t.extractionVersion,t.modelSettings,t.schemaVersion,t.validationVersion]);assert(!settings.has(t.documentId)||settings.get(t.documentId)===version,'A/B/C must use identical extraction settings');settings.set(t.documentId,version);
  for(const m of metrics)assert(t.metrics[m]===null||Number.isFinite(t.metrics[m])&&t.metrics[m]!>=0,`Metric ${m} must be a measured nonnegative number or null`);
 }
 return {documents:settings.size,runs:trials.length,note:'Diagnostic set only. Null means unmeasured; PDFs are separate. No universal accuracy percentage.',missingReferences:Array.from(settings.keys()).filter(id=>!trials.some(t=>t.documentId===id&&t.variant==='B')&&!trials.some(t=>t.documentId===id&&t.variant==='PDF')),variants:Object.fromEntries(['A','B','C','PDF'].map(v=>[v,Object.fromEntries(metrics.map(m=>{const values=trials.filter(t=>t.variant===v&&t.metrics[m]!==null).map(t=>t.metrics[m]!);return [m,{measured:values.length,mean:values.length?values.reduce((a,b)=>a+b,0)/values.length:null}];}))]))};
}
if(process.argv[2]){readFile(process.argv[2],'utf8').then(text=>compare(JSON.parse(text))).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});}
