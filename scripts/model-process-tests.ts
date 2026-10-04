import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {ModelProcess} from '../lib/server/model-process';
async function main() {
 let starts=0;
 const worker=new ModelProcess('semantic',()=>{
  starts++;
  return spawn(process.execPath,['-e',`const r=require('readline').createInterface({input:process.stdin});let count=0;r.on('line',line=>{const q=JSON.parse(line);if(q.args[0]==='hang')return;if(q.args[0]==='exit')return process.exit(1);process.stdout.write(JSON.stringify({id:q.id,output:JSON.stringify({count:++count,args:q.args})})+'\\n');});`],{stdio:['pipe','pipe','pipe']});
 });
 try {
  const results=await Promise.all([worker.run(['first']),worker.run(['second'])]);
  assert.deepEqual(results.map(r=>JSON.parse(r)),[{count:1,args:['first']},{count:2,args:['second']}]);assert.equal(starts,1);
  const cancel=new AbortController();const pending=worker.run(['hang'],cancel.signal);setTimeout(()=>cancel.abort(),30);await assert.rejects(pending,/cancelled/);
  assert.equal(JSON.parse(await worker.run(['after-abort'])).count,1);assert.equal(starts,2);
  await assert.rejects(worker.run(['exit']),/exited/);
  assert.equal(JSON.parse(await worker.run(['after-exit'])).count,1);assert.equal(starts,3);
  const aborted=new AbortController();aborted.abort();await assert.rejects(worker.run(['never'],aborted.signal));
  assert.equal(JSON.parse(await worker.run(['last'])).count,2);
  console.log('PASS persistent model protocol: ordered isolated responses, process reuse, abort kills/restarts, crash recovery, pre-aborted work never runs.');
 } finally {worker.stop();}
}
void main();
