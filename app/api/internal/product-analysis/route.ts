import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureError} from '@/lib/server/capture-http';
import {productAnalysisTrace} from '@/lib/server/product-analysis-trace';
export const runtime='nodejs';
export async function GET(request:Request){try{
 const actor=await captureActor(request),q=new URL(request.url).searchParams;
 return NextResponse.json(await productAnalysisTrace(actor,{product:q.get('product')||'',profile:q.get('profile')||undefined,asset:q.get('asset')||undefined,run:q.get('run')||undefined,saved:q.get('view')==='saved',preview:q.get('view')==='preview',optionalPreview:q.get('optional')==='1'}),{headers:{'Cache-Control':'private, no-store'}});
}catch(e){return captureError(e);}}
