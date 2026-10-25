import {NextResponse} from 'next/server';
import {AuthError} from '@/lib/server/auth';
import {intelligenceActor,withIntelligenceReadCache} from '@/lib/server/intelligence-workspace';
import {exploreFilter} from '@/lib/intelligence/explore';
import {exploreShop} from '@/lib/server/intelligence-explore';
export const runtime='nodejs';
export const maxDuration=60;
export async function GET(request:Request){return withIntelligenceReadCache(async()=>{try{const q=new URL(request.url).searchParams;let filter;try{filter=exploreFilter(q);}catch(e){throw new AuthError((e as Error).message,400);}const result=await exploreShop(await intelligenceActor(),q.get('entity')||'',filter);return NextResponse.json(result,{headers:{'Cache-Control':'private, no-store'}});}catch(e){return NextResponse.json({error:e instanceof AuthError?e.message:'Product intelligence is temporarily unavailable. Retry.'},{status:e instanceof AuthError?e.status:503,headers:{'Cache-Control':'private, no-store'}});}});}
