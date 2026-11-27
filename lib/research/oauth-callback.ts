import { ResearchError, type OAuthCallbackInfo, type ResearchAdapter } from "./contract";

/** Retain every signed Shopify field, but expose only protocol-specific evidence to the adapter. */
export function parseOAuthCallback(adapter: ResearchAdapter, input: { state: string; code: string; callbackQuery?: string }): OAuthCallbackInfo {
  const invalid = () => new ResearchError("Invalid OAuth callback", "invalid_callback", 400);
  if (!input.state || input.state.length > 512 || !input.code || input.code.length > 8192 || (input.callbackQuery?.length ?? 0) > 16384) throw invalid();
  const params = new URLSearchParams(input.callbackQuery ?? new URLSearchParams({ state: input.state, code: input.code }).toString());
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length || params.get("state") !== input.state || params.get("code") !== input.code) throw invalid();
  const kind = adapter.oauth?.callbackKind ?? "standard";
  // Legacy synthetic callbacks use this routing parameter. It is never provider evidence.
  if (params.has("op") && params.get("op") !== "oauth_callback") throw invalid();
  if (kind === "shopify") {
    if (!params.get("shop") || !params.get("hmac") || !params.get("timestamp")) throw invalid();
    return { kind, signedQuery: input.callbackQuery ?? "" };
  }
  const allowed = kind === "zoho" ? ["state", "code", "location", "accounts-server", "op"] : ["state", "code", "op"];
  if (keys.some(key => !allowed.includes(key))) throw invalid();
  if (kind === "zoho") {
    const location = params.get("location") ?? undefined;
    const accountsServer = params.get("accounts-server") ?? undefined;
    if (location && !/^[a-z]{2,3}$/.test(location)) throw invalid();
    if (accountsServer) {
      let url: URL;
      try { url = new URL(accountsServer); } catch { throw invalid(); }
      if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/" ||
          !adapter.manifest.endpoints.some(rule => rule.purpose === "auth" && rule.host === url.hostname)) throw invalid();
    }
    return { kind, ...(location ? { location } : {}), ...(accountsServer ? { accountsServer } : {}) };
  }
  return { kind: "standard" };
}
