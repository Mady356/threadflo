import { headers } from "next/headers";
import { appVersionFromEnv, deviceCategory, type DeviceCategory } from "@/lib/observability/model";

export async function ambientRequestContext(): Promise<{ requestId?: string; deviceCategory?: DeviceCategory; appVersion: string }> {
  const appVersion = appVersionFromEnv();
  try {
    const headerStore = await headers();
    const requestId = headerStore.get("x-request-id") || headerStore.get("x-vercel-id") || undefined;
    return {
      appVersion,
      requestId: requestId?.slice(0, 80),
      deviceCategory: deviceCategory(headerStore.get("user-agent")),
    };
  } catch {
    return { appVersion };
  }
}
