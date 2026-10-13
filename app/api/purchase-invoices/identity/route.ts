import { NextResponse } from 'next/server';
import { captureActor } from '@/lib/server/smart-capture';
import { captureError } from '@/lib/server/capture-http';
import {boundedBody} from '@/lib/server/vision-storage';
import { resolvePurchaseColours } from '@/lib/server/purchase-colour-identity';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';

export async function POST(request: Request) {
  try {
    const actor = await captureActor(request), body = await (await boundedBody(request,1024*1024)).json();
    const doc = await resolvePurchaseColours(actor,body.document as VoucherDocument);
    return NextResponse.json({document:doc},{headers:{'Cache-Control':'no-store'}});
  } catch(e) { return captureError(e); }
}
