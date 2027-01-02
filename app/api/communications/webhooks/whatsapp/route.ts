import { after } from "next/server";
import { billInboxOn, drainBillInbox } from "@/lib/communications/bill-inbox";
import { handleCloudWebhookGet, handleCloudWebhookPost } from "@/lib/communications/webhook";
import { scheduleCommsWork } from "@/lib/communications/worker";
import { drainChats, readerOn } from "@/lib/whatsapp/read";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
/** Reading a forwarded bill happens after Meta has its answer. */
export const maxDuration = 240;

/** Meta subscription challenge. */
export async function GET(request: Request) {
  const r = handleCloudWebhookGet(new URL(request.url).searchParams);
  return new Response(r.body, { status: r.status, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
}

/** Signed Cloud API events: verified on raw bytes, stored, acknowledged; processed by the worker. */
export async function POST(request: Request) {
  const raw = new Uint8Array(await request.arrayBuffer());
  try {
    const r = await handleCloudWebhookPost(raw, request.headers.get("x-hub-signature-256"));
    if (r.status === 200) {
      scheduleCommsWork();
      if (billInboxOn()) after(() => drainBillInbox().catch((e) => console.error("[bill-inbox]", (e as Error)?.message)));
      if (readerOn()) after(() => drainChats().catch((e) => console.error("[whatsapp] reader", (e as Error)?.message)));
    }
    return new Response(r.body, { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    // Not stored: let Meta retry.
    console.error("[communications] webhook storage failed", (e as Error)?.message);
    return new Response("Temporarily unavailable", { status: 503 });
  }
}
