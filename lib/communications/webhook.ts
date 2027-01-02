import { isBillEvent, recordBillMessages } from "./bill-inbox";
import { takeMessages } from "@/lib/whatsapp/intake";
import { commsDB } from "./db";
import { recordWebhookEvents } from "./delivery";
import { cloudEnv, parseCloudWebhook, verifyCloudChallenge, verifyCloudSignature } from "./providers/cloud";

/**
 * Cloud API webhook handling, independent of Next.js so it can be tested
 * directly. The signature is verified on the raw bytes before parsing.
 */
export async function handleCloudWebhookPost(raw: Uint8Array, signature: string | null): Promise<{ status: number; body: string }> {
  const secret = cloudEnv().appSecret;
  if (!secret) return { status: 503, body: "Webhook not configured" };
  if (!verifyCloudSignature(raw, signature, secret)) return { status: 401, body: "Invalid signature" };
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(raw).toString("utf8"));
  } catch {
    return { status: 400, body: "Invalid JSON" };
  }
  // Accepted events are stored before we acknowledge; processing happens in the worker.
  const events = parseCloudWebhook(json), bills = events.filter(isBillEvent);
  // Threadflo's own number for forwarded bills. Every other number belongs to one shop.
  if (bills.length) await recordBillMessages(bills);
  // A number the WhatsApp employee reads: only chosen chats are kept, and the rest never reach the job messages either.
  const rest = await takeMessages(events.filter((e) => !isBillEvent(e)));
  if (!rest.length) return { status: 200, body: JSON.stringify({ ok: true }) };
  const result = await recordWebhookEvents(commsDB(), "whatsapp_cloud", rest);
  return { status: 200, body: JSON.stringify({ ok: true, ...result }) };
}

export function handleCloudWebhookGet(params: URLSearchParams): { status: number; body: string } {
  const token = cloudEnv().verifyToken;
  if (!token) return { status: 503, body: "Webhook not configured" };
  const challenge = verifyCloudChallenge(params, token);
  return challenge ? { status: 200, body: challenge } : { status: 403, body: "Forbidden" };
}
