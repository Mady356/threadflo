import { hostedHqConfig } from "./hosted-hq-config";

export const hqChatGptMcpPath = "/api/internal/living-map/chatgpt";
export const hqChatGptMetadataPath = "/.well-known/oauth-protected-resource";
export const hqChatGptConsentPath = "/internal/control-room/chatgpt-consent";

export function isHqChatGptAuthorizationId(value: unknown): value is string {
  return typeof value === "string" && (/^[A-Za-z0-9_-]{32}$/.test(value) ||
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value));
}

export function hostedHqChatGptReader(env: Record<string, string | undefined> = process.env) {
  if (env.THREADFLO_HQ_CHATGPT_READER !== "1") return null;
  const config = hostedHqConfig(env);
  if (!config || config.pilot || !env.THREADFLO_HQ_CHATGPT_HOME) return null;
  const home = env.THREADFLO_HQ_CHATGPT_HOME;
  if (!/^https:\/\/[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(home) || home === config.origin) return null;
  return { ...config, home, resource: config.origin + hqChatGptMcpPath, issuer: `https://${config.ref}.supabase.co/auth/v1` };
}
