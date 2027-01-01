import { AccountingError } from "@/lib/integrations/accounting/errors";
import { booksApiBase, trustedZohoHost } from "./config";
import { assertZohoWriteUnlocked } from "./write-lock";
import type { ZohoApiErrorBody, ZohoTokenResponse } from "./types";

export type ZohoRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  organizationId?: string;
  accessToken: string;
  apiDomain: string;
  query?: Record<string, string | number | undefined | null>;
  body?: Record<string, unknown> | null;
  signal?: AbortSignal;
};

export type ZohoClientLog = {
  operation: string;
  status?: number;
  durationMs: number;
  ok: boolean;
  providerCode?: string;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitter(base: number) {
  return base + Math.floor(Math.random() * base * 0.35);
}

/**
 * Reusable Zoho Books HTTP client.
 * Does not own tokens — caller supplies a valid access token.
 */
export class ZohoBooksClient {
  private onLog?: (entry: ZohoClientLog) => void;
  private send?: typeof fetch;
  private maxAttempts: number;

  /** `attempts`: 1 for a caller that counts its own calls. `fetch`: a made-up Zoho, in tests. */
  constructor(options?: { onLog?: (entry: ZohoClientLog) => void; fetch?: typeof fetch; attempts?: number }) {
    this.onLog = options?.onLog;
    this.send = options?.fetch;
    this.maxAttempts = options?.attempts ?? 4;
  }

  async request<T = unknown>(options: ZohoRequestOptions): Promise<T> {
    const method = options.method || "GET";
    if (method !== "GET") assertZohoWriteUnlocked();
    const base = booksApiBase(options.apiDomain);
    const url = new URL(`${base}${options.path.startsWith("/") ? options.path : `/${options.path}`}`);
    if (options.organizationId) {
      url.searchParams.set("organization_id", options.organizationId);
    }
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value === undefined || value === null || value === "") continue;
        if(key === "organization_id" && String(value)!==options.organizationId)throw new AccountingError("Organization override is not allowed",{code:"org_mismatch"});
        url.searchParams.set(key, String(value));
      }
    }

    let attempt = 0;
    const maxAttempts = this.maxAttempts;
    while (true) {
      attempt += 1;
      const started = Date.now();
      let response: Response;
      try {
        response = await (this.send ?? fetch)(url.toString(), {
          method,
          headers: {
            Authorization: `Zoho-oauthtoken ${options.accessToken}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: options.body ? JSON.stringify(options.body) : undefined,
          signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
          redirect: "error",
          cache: "no-store",
        });
      } catch (error) {
        this.onLog?.({ operation: `${method} ${options.path}`, durationMs: Date.now() - started, ok: false });
        if (method !== "GET" || attempt >= maxAttempts) {
          throw new AccountingError(error instanceof Error ? error.message : "Network failure", {
            code: method === "GET" ? "network_error" : "write_uncertain",
            retryable: method === "GET",
          });
        }
        await sleep(jitter(400 * 2 ** (attempt - 1)));
        continue;
      }

      const durationMs = Date.now() - started;
      const text = await response.text();
      let json: Record<string, unknown> = {};
      try {
        json = text ? JSON.parse(text) as Record<string, unknown> : {};
      } catch {
        throw new AccountingError("Zoho returned an unreadable response", { code: method === "GET" ? "invalid_response" : "write_uncertain", retryable: method === "GET" });
      }

      if (response.status === 401) {
        this.onLog?.({ operation: `${method} ${options.path}`, status: 401, durationMs, ok: false, providerCode: "401" });
        throw new AccountingError("Zoho authentication failed", {
          code: "auth_failed",
          retryable: true,
          status: 401,
          providerCode: "401",
        });
      }

      if (response.status === 429) {
        this.onLog?.({ operation: `${method} ${options.path}`, status: 429, durationMs, ok: false, providerCode: "429" });
        if (method !== "GET" || attempt >= maxAttempts) {
          throw new AccountingError("Zoho rate limit exceeded", {
            code: "rate_limited",
            retryable: true,
            status: 429,
            providerCode: "429",
          });
        }
        const retryAfter = Number(response.headers.get("retry-after") || 0);
        await sleep(Math.min(5000,jitter(retryAfter > 0 ? retryAfter * 1000 : 800 * 2 ** (attempt - 1))));
        continue;
      }

      if (response.status >= 500) {
        this.onLog?.({ operation: `${method} ${options.path}`, status: response.status, durationMs, ok: false });
        if (method !== "GET" || attempt >= maxAttempts) {
          throw new AccountingError("Zoho server error", {
            code: method === "GET" ? "provider_5xx" : "write_uncertain",
            retryable: method === "GET",
            status: response.status,
          });
        }
        await sleep(jitter(600 * 2 ** (attempt - 1)));
        continue;
      }

      if (!response.ok || (json.code !== undefined && Number(json.code) !== 0)) {
        const errBody = json as ZohoApiErrorBody;
        const message = errBody.message || `Zoho API error (${response.status})`;
        this.onLog?.({
          operation: `${method} ${options.path}`,
          status: response.status,
          durationMs,
          ok: false,
          providerCode: String(errBody.code ?? response.status),
        });
        throw new AccountingError(message, {
          code: "validation_error",
          retryable: false,
          status: response.status,
          providerCode: String(errBody.code ?? ""),
        });
      }

      this.onLog?.({ operation: `${method} ${options.path}`, status: response.status, durationMs, ok: true });
      return json as T;
    }
  }

  get<T = unknown>(options: Omit<ZohoRequestOptions, "method" | "body">) {
    return this.request<T>({ ...options, method: "GET" });
  }

  post<T = unknown>(options: Omit<ZohoRequestOptions, "method">) {
    return this.request<T>({ ...options, method: "POST" });
  }

  put<T = unknown>(options: Omit<ZohoRequestOptions, "method">) {
    return this.request<T>({ ...options, method: "PUT" });
  }

  delete<T = unknown>(options: Omit<ZohoRequestOptions, "method" | "body">) {
    return this.request<T>({ ...options, method: "DELETE" });
  }
}

export async function exchangeZohoAuthorizationCode(input: {
  accountsServer: string;
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<ZohoTokenResponse> {
  const accounts = trustedZohoHost(input.accountsServer,"accounts");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code: input.code,
  });
  const response = await fetch(`${accounts}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    redirect: "error", signal: AbortSignal.timeout(20_000), cache: "no-store",
    body,
  });
  const json = await response.json() as ZohoTokenResponse & ZohoApiErrorBody;
  if (!response.ok || !json.access_token) {
    throw new AccountingError(json.message || "Failed to exchange Zoho authorization code", {
      code: "oauth_exchange_failed",
      retryable: false,
      status: response.status,
    });
  }
  return json;
}

export async function refreshZohoAccessToken(input: {
  accountsServer: string;
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}): Promise<ZohoTokenResponse> {
  const accounts = trustedZohoHost(input.accountsServer,"accounts");
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: input.clientId,
    client_secret: input.clientSecret,
    refresh_token: input.refreshToken,
  });
  const response = await fetch(`${accounts}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    redirect: "error", signal: AbortSignal.timeout(20_000), cache: "no-store",
    body,
  });
  const json = await response.json() as ZohoTokenResponse & ZohoApiErrorBody;
  if (!response.ok || !json.access_token) {
    throw new AccountingError(json.message || "Failed to refresh Zoho access token", {
      code: "oauth_refresh_failed",
      retryable: false,
      status: response.status,
    });
  }
  return json;
}

export async function revokeZohoRefreshToken(input: {
  accountsServer: string;
  token: string;
}): Promise<void> {
  const accounts = trustedZohoHost(input.accountsServer,"accounts");
  try {
    await fetch(`${accounts}/oauth/v2/token/revoke`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({token:input.token}), redirect:"error", signal:AbortSignal.timeout(20_000),
    });
  } catch {
    // Best-effort revocation; disconnect still proceeds locally.
  }
}
