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

/** HTTP capture only. No browser SDK, no autocapture, no session replay. */
export function buildPosthogCapture(event: PosthogCaptureInput, env: { key?: string; host?: string }) {
  if (!env.key) return null;
  const host = (env.host || "https://us.i.posthog.com").replace(/\/$/, "");
  return {
    url: `${host}/capture/`,
    body: {
      api_key: env.key,
      event: event.name,
      distinct_id: event.actorUserId || event.businessId,
      properties: {
        workflow: event.workflow,
        status: event.status,
        business_id: event.businessId,
        app_version: event.appVersion || null,
        device_category: event.deviceCategory || null,
        error_code: event.errorCode || null,
        $process_person_profile: false,
      },
      timestamp: event.occurredAt,
    },
  };
}
