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
  const result = await recordWebhookEvents(commsDB(), "whatsapp_cloud", parseCloudWebhook(json));
  return { status: 200, body: JSON.stringify({ ok: true, ...result }) };
}

export function handleCloudWebhookGet(params: URLSearchParams): { status: number; body: string } {
  const token = cloudEnv().verifyToken;
  if (!token) return { status: 503, body: "Webhook not configured" };
  const challenge = verifyCloudChallenge(params, token);
  return challenge ? { status: 200, body: challenge } : { status: 403, body: "Forbidden" };
}
