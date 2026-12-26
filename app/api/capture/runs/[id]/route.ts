import { NextResponse, after } from "next/server";
import { scheduleInvoiceRun } from "@/lib/server/invoice-dispatch";
import { captureActor,captureDB } from "@/lib/server/smart-capture";
import { captureError, captureBody } from "@/lib/server/capture-http";
import { garmentForCapture, garmentRPC } from "@/lib/server/garment-queue";
import { readCaptureRun, retryCapture } from "@/lib/server/capture-runs";
import { CLASSIFICATION_LANE } from '@/lib/server/classification-lane';
import {capScopeId} from '@/lib/server/cap-match-scope';
import {hostedPhotoRun} from '@/lib/server/photo-reading';
export const runtime = "nodejs";
export const maxDuration = 240;
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  try {
    const a = await captureActor(request),
      row = await readCaptureRun(a, (await params).id);
    const result=row.mode==='product'?{id:row.id,status:row.status,stage:row.stage,current_profile_revision:row.current_profile_revision,suggestionCount:row.suggestionCount,reviewedCount:row.reviewedCount,attempts:row.attempts,error:row.error,result:{stages:row.result?.stages?.map((s:{id:string;status:string})=>({id:s.id,status:s.status}))}}:row;
    if(row.mode==='product'&&row.status==='queued'){
      let workers=captureDB().from('product_worker_heartbeats').select('last_seen').gte('last_seen',new Date(Date.now()-90000).toISOString());
      workers=row.profile_shape?.classificationLane===CLASSIFICATION_LANE
        ? workers.contains('capabilities',{classificationScope:capScopeId(a.businessId,row.entity_id)})
        : workers.is('capabilities->>classificationScope',null);
      const worker=await workers.limit(1);
      Object.assign(result,{workerAvailable:hostedPhotoRun(row)||!worker.error&&Boolean(worker.data?.length)});
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return captureError(e);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const a = await captureActor(request),
      id = (await params).id,
      body = await captureBody(request);
    if (body.action === "cancel") {
      const owned=await readCaptureRun(a, id);if(owned.user_id!==a.userId)throw Error('Only the originating operator may cancel analysis.');
      {
        const job = await garmentForCapture(id);
        if (job)
          await garmentRPC("cancel_garment_job", {
            p_business: a.businessId,
            p_id: job.id,
          });
      }
      return NextResponse.json(await readCaptureRun(a, id));
    }
    const row =
      body.action === "resume"
        ? await readCaptureRun(a, id)
        : await retryCapture(a, id);
    scheduleInvoiceRun(row, after);
    return NextResponse.json(row);
  } catch (e) {
    return captureError(e);
  }
}
