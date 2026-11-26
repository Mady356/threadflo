import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { captureActor } from "@/lib/server/vision-capture-session";
import { publishRealGarmentDataset, recordRealGarmentSource } from "@/lib/server/real-garment-dataset";
import { assertEvaluationEnabled } from "@/lib/server/verified-evaluation";
import { AuthError } from "@/lib/server/auth";

export const runtime="nodejs";
export async function POST(request:Request){
 try{
  assertEvaluationEnabled();
  const actor=await captureActor(request);const body=await captureBody(request);
  if(!["authorize","revoke","publish"].includes(String(body.action)))throw new AuthError("Invalid dataset action.",400);
  const saved=body.action==="publish"?await publishRealGarmentDataset(actor,body):await recordRealGarmentSource(actor,body);
  return NextResponse.json({saved},{headers:{"Cache-Control":"no-store"}});
 }catch(error){return captureError(error);}
}
