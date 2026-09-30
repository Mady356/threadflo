import {NextResponse} from 'next/server';
import {AuthError} from './auth';
import {boundedBody} from './vision-storage';
import {CaptureContractError} from '@/lib/smart-capture/validation';
export async function captureBody(request:Request){return (await boundedBody(request,64*1024)).json();}
export function captureError(error:unknown){
 return NextResponse.json({error:error instanceof AuthError||error instanceof CaptureContractError?error.message:'Capture could not be processed. Saved originals and confirmed details are retained.'},{status:error instanceof AuthError?error.status:400,headers:{'Cache-Control':'no-store'}});
}
