import {claimGarment,renewGarment,publishGarment,closeGarmentDB} from '../lib/server/garment-queue';
async function main(){
 const [action,id]=process.argv.slice(2);const job=await claimGarment(`pid:${process.pid}`,1,id);console.log(JSON.stringify({event:'claim',pid:process.pid,job:job?.id,token:job?.claim_token,attempt:job?.attempts}));
 if(job&&action==='hold'){
  const timer=setInterval(()=>{void renewGarment(job,1);},150);await new Promise(r=>setTimeout(r,2500));clearInterval(timer);
  console.log(JSON.stringify({event:'complete',ok:await publishGarment(job,'finish',{status:'needs_review',output:{owner:process.pid}})}));
 }else if(job&&action==='stale'){
  await new Promise(r=>process.stdin.once('data',r));process.stdin.pause();
  console.log(JSON.stringify({event:'stale',renew:await renewGarment(job,1),partial:await publishGarment(job,'late-partial',{output:{stale:true}}),final:await publishGarment(job,'late-final',{status:'needs_review',output:{stale:true}}),error:await publishGarment(job,'late-error',{status:'failed',error:'stale failure'})}));
 }
 await closeGarmentDB();
}
main().catch(e=>{console.error(e);process.exitCode=1;});
