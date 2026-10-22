import { createHash } from "node:crypto";

export type PosthogCaptureInput = {
  name: string;
  businessId: string;
  actorUserId?: string | null;
  workflow: string;
  status: string;
  appVersion?: string | null;
  deviceCategory?: string | null;
  errorCode?: string | null;
  occurredAt?: string;
};

function stableHandle(value: string) {
  return createHash("sha256").update(`threadflo-ops:${value}`).digest("hex").slice(0, 24);
}

function captureOrigin(host: string | undefined) {
  try {
    const url = new URL(host || "https://us.i.posthog.com");
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** HTTP capture only. No browser SDK, no autocapture, no session replay. */
export function buildPosthogCapture(event: PosthogCaptureInput, env: { key?: string; host?: string }) {
  if (!env.key) return null;
  const origin = captureOrigin(env.host);
  if (!origin) return null;
  return {
    url: `${origin}/capture/`,
    body: {
      api_key: env.key,
      event: event.name,
      distinct_id: stableHandle(event.actorUserId || event.businessId),
      properties: {
        workflow: event.workflow,
        status: event.status,
        business: stableHandle(event.businessId),
        app_version: event.appVersion || null,
        device_category: event.deviceCategory || null,
        error_code: event.errorCode || null,
        $process_person_profile: false,
      },
      timestamp: event.occurredAt,
    },
  };
}

export const POSTHOG_TIMEOUT_MS = 400;
