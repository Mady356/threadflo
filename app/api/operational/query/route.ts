import {instrumentRoute,perfSpan} from '@/lib/server/performance';
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { loadOperationalSnapshot } from "@/lib/server/operational/load-snapshot";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {salesLocalDB} from '@/lib/server/sales-database';
import {salesLocalSnapshot} from '@/lib/server/sales-local-snapshot';
import {intelligenceLocalDB} from '@/lib/server/intelligence-database';
import {intelligenceLocalSnapshot} from '@/lib/server/intelligence-local-snapshot';

/**
 * Returns canonical operational snapshot for the authenticated business.
 * Child rows are loaded only for parents that belong to that business.
 */
async function handleGET(request: Request) {
  if(intelligenceLocalDB()){try{return await intelligenceLocalSnapshot()}catch(error){return error instanceof AuthError?authErrorResponse(error):NextResponse.json({error:'Local Intelligence fixture unavailable'},{status:503})}}
  if(salesLocalDB()) {try{return await salesLocalSnapshot();}catch(error){return error instanceof AuthError?authErrorResponse(error):NextResponse.json({error:'Local Sales fixture unavailable'},{status:503});}}
  if (!isSupabaseConfigured() || !hasSupabaseAdminClient()) {
    return NextResponse.json({ error: "Operational backend is not configured." }, { status: 503 });
  }

  try {
    const actor = await perfSpan("auth",()=>requireOperationalActor());
    const url = new URL(request.url);
    const claimed = url.searchParams.get("businessId");
    if (claimed && claimed !== actor.businessId && claimed !== actor.businessGroupId) {
      return NextResponse.json({ error: "Forged business id rejected." }, { status: 403 });
    }

    const snapshot = await loadOperationalSnapshot(actor);
    const response=NextResponse.json({
      ok: true,
      complete: snapshot.complete,
      limitsHit: snapshot.limitsHit,
      businessId: actor.businessId,
      businessGroupId: actor.businessGroupId,
      isDemo: actor.isDemo,
      generatedAt: new Date().toISOString(),
      data: snapshot.data,
    });
    response.headers.set("Cache-Control","private, no-store");
    return response;
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ ok: false, error: "Operational snapshot failed." }, { status: 500 });
  }
}

export const GET=instrumentRoute('operational-query',handleGET);
