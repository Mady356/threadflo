import assert from "node:assert/strict";
import { GET as readReview,POST as saveReview } from "../app/api/vision/motif-identities/reviews/route";
import { POST as datasetAction } from "../app/api/vision/evaluation/dataset/route";

async function main(){
 delete process.env.THREADFLO_MOTIF_IDENTITIES;delete process.env.THREADFLO_VISION_EVALUATION;
 const request=new Request("http://localhost/api/vision/motif-identities/reviews?entity=fixture");
 assert.equal((await readReview(request)).status,404);
 assert.equal((await saveReview(new Request(request.url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"begin",independent:true})}))).status,404);
 assert.equal((await datasetAction(new Request("http://localhost/api/vision/evaluation/dataset",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"publish"})}))).status,404);
 process.env.THREADFLO_VISION_EVALUATION="1";
 assert.equal((await datasetAction(new Request("http://localhost/api/vision/evaluation/dataset",{method:"POST"}))).status,404);
 delete process.env.THREADFLO_VISION_EVALUATION;process.env.THREADFLO_MOTIF_IDENTITIES="1";
 assert.equal((await datasetAction(new Request("http://localhost/api/vision/evaluation/dataset",{method:"POST"}))).status,404);
 delete process.env.THREADFLO_MOTIF_IDENTITIES;
 console.log("PASS Phase7 review and dataset APIs refuse disabled flags before attempting authentication, storage or worker processing. Both existing evaluation flags remain required.");
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
