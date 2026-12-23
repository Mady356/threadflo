import { hostedHqConfig } from "./hosted-hq-config";

/**
 * Addresses and clients of the HQ connector for Claude chats (docs/architecture/hq-chat-connector.md). No Node module
 * and no setting of its own: it exists wherever the hosted HQ does, and does nothing until migration 011 is applied.
 */

export const hqChatMcpPath = "/api/internal/hq-chat/mcp";
export const hqChatTokenPath = "/api/internal/hq-chat/token";
export const hqChatRegisterPath = "/api/internal/hq-chat/register";
export const hqChatDecidePath = "/api/internal/hq-chat/authorize";
export const hqChatConnectionsPath = "/api/internal/hq-chat/connections";
export const hqChatConsentPath = "/internal/control-room/connect-claude";
export const hqChatResourceMetadataPath = "/.well-known/oauth-protected-resource" + hqChatMcpPath;
export const hqChatServerMetadataPath = "/.well-known/oauth-authorization-server";
export const hqChatScope = "hq:drafts";

/** The paths Claude itself calls, without a founder session, and how. Each route checks its own proof. */
export const hqChatOpenRoutes: Record<string, readonly string[]> = {
  [hqChatResourceMetadataPath]: ["GET"],
  [hqChatServerMetadataPath]: ["GET"],
  [hqChatRegisterPath]: ["POST"],
  [hqChatTokenPath]: ["POST"],
  // Claude probes GET for a stream. The route has none, so Next answers 405, as the MCP transport asks.
  [hqChatMcpPath]: ["POST", "GET"],
};

export function hostedHqChat(env: Record<string, string | undefined> = process.env) {
  if (env.THREADFLO_HQ_CHATGPT_READER === "1") return null;
  const config = hostedHqConfig(env);
  if (!config || config.pilot) return null;
  return { origin: config.origin, host: new URL(config.origin).host, resource: config.origin + hqChatMcpPath };
}
export type HqChatConfig = NonNullable<ReturnType<typeof hostedHqChat>>;

/**
 * The only clients HQ accepts: ChatGPT (below) and Claude's own two, by the Client ID Metadata Documents Anthropic publishes (read on
 * 22 December 2026). HQ never fetches a client's document: what they say is fixed here, so nobody can make HQ request
 * an address, and no other return address can ever receive a code. Claude Code listens on this computer, on any port.
 */
export const hqChatClients = {
  claude: { id: "https://claude.ai/oauth/mcp-oauth-client-metadata", name: "Claude",
    redirect: (uri: string) => uri === "https://claude.ai/api/mcp/auth_callback" },
  "claude-code": { id: "https://claude.ai/oauth/claude-code-client-metadata", name: "Claude Code",
    redirect: (uri: string) => {
      const match = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::([1-9]\d{0,4}))?\/callback$/.exec(uri);
      return Boolean(match) && Number(match![1] ?? 80) <= 65535;
    } },
  // OpenAI's fixed document and return address for servers that name themselves in every answer (`iss`), as HQ does
  // (developers.openai.com/plugins/build/auth, read on 23 December 2026). Needs migration 013.
  chatgpt: { id: "https://chatgpt.com/oauth/client.json", name: "ChatGPT",
    redirect: (uri: string) => uri === "https://chatgpt.com/connector_platform_oauth_redirect" },
} as const;
export type HqChatClient = keyof typeof hqChatClients;

export const hqChatClient = (id: unknown): HqChatClient | null =>
  (Object.keys(hqChatClients) as HqChatClient[]).find(key => hqChatClients[key].id === id) ?? null;
