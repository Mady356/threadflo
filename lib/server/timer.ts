import { timingSafeEqual } from "node:crypto";

/** Whether this is Vercel's own timer (vercel.json, "crons"), which alone knows CRON_SECRET. Without that setting nobody is. */
export function fromTimer(request: Request) {
  const secret = process.env.CRON_SECRET ?? "", sent = Buffer.from(request.headers.get("authorization") ?? ""), right = Buffer.from(`Bearer ${secret}`);
  return Boolean(secret) && sent.length === right.length && timingSafeEqual(sent, right);
}
