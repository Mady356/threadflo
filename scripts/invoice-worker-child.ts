import {claimCapture,getGarmentJob,closeGarmentDB} from '../lib/server/garment-queue';
import {runOwnedGarment} from '../lib/server/garment-worker';
import {executeInvoice} from '../lib/server/invoice-worker';
import {invoiceFixture} from './fixtures/invoice';
async function main(){const id=process.argv[2],claim=await claimCapture(`invoice-process-${process.pid}`,'invoice',2,id);if(claim)await runOwnedGarment(claim,ctx=>executeInvoice(claim,ctx,async()=>[{name:'fixture.json',mime:'application/pdf',bytes:Buffer.from('test-only')}],async()=>{await new Promise(r=>setTimeout(r,2500));return structuredClone(invoiceFixture);}),{leaseSeconds:2,heartbeatMs:250});console.log(JSON.stringify({claimed:Boolean(claim),status:(await getGarmentJob(id))?.status}));await closeGarmentDB();}
void main().catch(e=>{console.error(e);process.exitCode=1;void closeGarmentDB();});
