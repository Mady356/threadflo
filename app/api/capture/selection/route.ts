import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {readSelection,setSelection} from '@/lib/server/capture-selection';
export const runtime='nodejs';
export async function POST(request:Request){try{const a=await captureActor(request),b=await captureBody(request);return NextResponse.json(b.action==='read'?await readSelection(a,b.target):await setSelection(a,b.target,b.assetIds,b.revision));}catch(e){return captureError(e);}}
