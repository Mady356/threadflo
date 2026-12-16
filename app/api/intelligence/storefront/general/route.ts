import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";
import { boundedBody } from "@/lib/server/vision-storage";
import { generalChoices, generalDetail, generalByRequest, startGeneralInvestigation, reviewGeneralFinding, createGeneralLocalPreview } from "@/lib/server/storefront-general-service";
export const runtime="nodejs";
export const maxDuration=120;
export const dynamic="force-dynamic";
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
const fail=(error:unknown)=>error instanceof AuthError?json({error:error.message},error.status):json({error:"The investigation could not finish. Reopen its saved history before retrying."},503);
export async function GET(request:Request){try{const actor=await intelligenceActor(),q=new URL(request.url).searchParams,entity=uuid(q.get("entity"));return json(q.get("id")?await generalDetail(actor,entity,uuid(q.get("id"))):q.get("requestId")?await generalByRequest(actor,entity,uuid(q.get("requestId"))):await generalChoices(actor,entity));}catch(error){return fail(error);}}
export async function POST(request:Request){try{
 if((request.headers.get("origin")&&request.headers.get("origin")!==new URL(request.url).origin)||request.headers.get("sec-fetch-site")==="cross-site")throw new AuthError("Request not allowed.",403);
 if(!request.headers.get("content-type")?.startsWith("application/json"))throw new AuthError("A JSON request is required.",415);
 const actor=await intelligenceActor(),body=await(await boundedBody(request,12000)).json().catch(()=>null);
 if(!body||typeof body!=="object"||Array.isArray(body))throw new AuthError("Invalid request.",400);
 const entity=uuid(body.entity);
 if(body.action==="investigate")return json(await startGeneralInvestigation(actor,entity,body));
 if(body.action==="preview")return json(await createGeneralLocalPreview(actor,entity,body));
 if(body.action==="review")return json(await reviewGeneralFinding(actor,entity,body));
 throw new AuthError("Choose an investigation or recommendation review.",400);
}catch(error){return fail(error);}}
