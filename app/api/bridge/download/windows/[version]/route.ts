import { NextResponse } from "next/server";
import { getBridgePageAccess } from "@/lib/bridge/context";
import {
  BRIDGE_DOWNLOAD_EXPIRY_SECONDS,
  BRIDGE_RELEASE_BUCKET,
  windowsBridgeRelease,
} from "@/lib/bridge/windows-release";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, { params }: { params: Promise<{ version: string }> }) {
  try {
    const { authenticated, context } = await getBridgePageAccess();
    if (!authenticated || !context?.userId) {
      return NextResponse.json({ error: "Sign in to download Bridge." }, { status: 401, headers });
    }
    if (!context.canManage) {
      return NextResponse.json({ error: "Only an owner or admin can download Bridge." }, { status: 403, headers });
    }

    const release = windowsBridgeRelease(context.businessId);
    if (!release || release.version !== (await params).version) {
      return NextResponse.json({ error: "This Bridge release is not available." }, { status: 404, headers });
    }

    const storage = createSupabaseAdminClient().storage;
    const { data: bucket, error: bucketError } = await storage.getBucket(BRIDGE_RELEASE_BUCKET);
    if (!bucketError && bucket?.public === false) {
      const { data, error } = await storage.from(BRIDGE_RELEASE_BUCKET).createSignedUrl(
        release.objectPath, BRIDGE_DOWNLOAD_EXPIRY_SECONDS, { download: release.filename },
      );
      if (!error && data?.signedUrl) return NextResponse.redirect(data.signedUrl, { status: 307, headers });
    }
  } catch {
    // Keep Storage signing tokens and runtime configuration out of errors.
  }
  return NextResponse.json({ error: "Bridge download is temporarily unavailable." }, { status: 503, headers });
}
