import { NextResponse } from "next/server";
import { readNow } from "@/lib/integrations/providers/razorpay";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";
import { readRazorpayPayments } from "@/lib/server/connection-agents/readers/razorpay";

/** Reading a busy account's payments takes longer than the two dates did. */
export const maxDuration = 120;
/** One live read-only check against the provider. Payments are read and kept only for a shop that switched on a line that needs them; otherwise nothing is imported. */
export async function POST() {
  try {
    const { businessId } = await owner(), run = await readRazorpayPayments(businessId);
    return NextResponse.json(run.ran ? { ok: true, complete: run.complete } : await readNow(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
