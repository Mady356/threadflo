import { NextRequest, NextResponse } from "next/server";
import { assertZohoWebhookSignature, verifyZohoWebhookSignature } from "@/lib/integrations/accounting";
import { insertWebhookEvent } from "@/lib/integrations/accounting/repository";
import { isAccountingError } from "@/lib/integrations/accounting/errors";

/**
 * Zoho Books webhook receiver.
 * V1: verify signature, log event, return quickly. No operational overwrites.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature =
    request.headers.get("x-zoho-webhook-signature")
    || request.headers.get("x-hub-signature")
    || request.headers.get("x-zoho-signature");

  try {
    if (!verifyZohoWebhookSignature({ rawBody, signatureHeader: signature })) {
      await insertWebhookEvent({
        provider: "zoho_books",
        payload: { raw: rawBody.slice(0, 2000) },
        status: "rejected",
        error: "Invalid signature",
      });
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    assertZohoWebhookSignature({ rawBody, signatureHeader: signature });

    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      payload = { raw: rawBody };
    }

    const eventId = String(payload.event_id || payload.eventId || payload.id || "") || null;
    await insertWebhookEvent({
      provider: "zoho_books",
      event_id: eventId,
      entity_type: String(payload.entity || payload.module || "") || null,
      event_type: String(payload.event_type || payload.event || "") || null,
      payload,
      status: "received",
    });

    // Async reconciliation can be added later. V1 acknowledges only.
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (isAccountingError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status || 400 });
    }
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
