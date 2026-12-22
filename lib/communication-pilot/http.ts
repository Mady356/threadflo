import type { NextRequest } from "next/server";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { pilotStore } from "./db";

/** The WhatsApp routes exist only on the hosted HQ, on its own host. Anywhere else they are not found. */
export function hqWhatsAppStore(req: NextRequest) {
  const config = hostedHqConfig();
  return config && process.env.THREADFLO_HQ_CHATGPT_READER !== "1" && req.headers.get("host") === new URL(config.origin).host ? pilotStore() : null;
}

export const reply = (status: number, body: string, type = "application/json") =>
  new Response(body, { status, headers: { "content-type": type, "cache-control": "no-store" } });
