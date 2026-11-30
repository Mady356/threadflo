import { sourceMigrationEnabled } from "@/lib/bridge/migration/access";
import { cookies } from "next/headers";
import { generateOAuthState } from "@/lib/integrations/accounting/crypto";
import { AccountingError } from "@/lib/integrations/accounting/errors";
import {
  ZOHO_BOOKS_SCOPES,
  ZOHO_DEFAULT_ACCOUNTS_SERVER,
  getZohoOAuthConfig,
  zohoBooksConfigured,
  trustedZohoHost,
} from "./config";
import {
  exchangeZohoAuthorizationCode,
  refreshZohoAccessToken,
  revokeZohoRefreshToken,
} from "./client";
import type { ZohoTokenResponse } from "./types";

import { assertOAuthStateMatch, assertOAuthContext } from "./oauth-state";
export { assertOAuthStateMatch } from "./oauth-state";

const OAUTH_STATE_COOKIE = "satvaseekr_zoho_oauth_state";
const OAUTH_BUSINESS_COOKIE = "satvaseekr_zoho_oauth_business";
const OAUTH_USER_COOKIE = "threadflo_zoho_oauth_user";
const OAUTH_ACCOUNTS_COOKIE = "satvaseekr_zoho_oauth_accounts";
const STATE_TTL_SECONDS = 60 * 15;

export function assertZohoConfigured() {
  if (!zohoBooksConfigured()) {
    throw new AccountingError(
      "Zoho Books is not configured. Set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REDIRECT_URI, and ZOHO_TOKEN_ENCRYPTION_KEY.",
      {
        code: "not_configured",
        retryable: false,
        status: 503,
      },
    );
  }
}

export function buildZohoAuthorizeUrl(input: {
  accountsServer?: string;
  state: string;
  includeOrderHistory?: boolean;
}): string {
  const { clientId, redirectUri } = getZohoOAuthConfig();
  const accounts = trustedZohoHost(
    input.accountsServer || ZOHO_DEFAULT_ACCOUNTS_SERVER,
    "accounts",
  );
  const url = new URL(`${accounts}/oauth/v2/auth`);
  url.searchParams.set("scope", input.includeOrderHistory
    ? [ZOHO_BOOKS_SCOPES, "ZohoBooks.salesorders.READ", "ZohoBooks.purchaseorders.READ"].join(",")
    : ZOHO_BOOKS_SCOPES);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", input.state);
  return url.toString();
}

export async function beginZohoOAuth(input: {
  businessId: string;
  userId: string;
  accountsServer?: string;
}): Promise<{ authorizeUrl: string; state: string }> {
  assertZohoConfigured();
  const state = generateOAuthState();
  const accountsServer = trustedZohoHost(
    input.accountsServer || ZOHO_DEFAULT_ACCOUNTS_SERVER,
    "accounts",
  );
  const jar = await cookies();
  jar.set(OAUTH_USER_COOKIE, input.userId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });
  jar.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });
  jar.set(OAUTH_BUSINESS_COOKIE, input.businessId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });
  jar.set(OAUTH_ACCOUNTS_COOKIE, accountsServer, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STATE_TTL_SECONDS,
  });
  return {
    state,
    authorizeUrl: buildZohoAuthorizeUrl({ accountsServer, state, includeOrderHistory: await sourceMigrationEnabled(input.businessId) }),
  };
}

export async function validateZohoOAuthCallback(input: {
  state: string | null;
  businessId: string;
  userId: string;
  accountsServer?: string | null;
}): Promise<{ businessId: string; accountsServer: string }> {
  const jar = await cookies();
  const expected = jar.get(OAUTH_STATE_COOKIE)?.value || "";
  const businessId = jar.get(OAUTH_BUSINESS_COOKIE)?.value || "";
  const userId = jar.get(OAUTH_USER_COOKIE)?.value || "";
  const accountsServer = trustedZohoHost(
    input.accountsServer ||
      jar.get(OAUTH_ACCOUNTS_COOKIE)?.value ||
      ZOHO_DEFAULT_ACCOUNTS_SERVER,
    "accounts",
  );

  jar.delete(OAUTH_USER_COOKIE);
  jar.delete(OAUTH_STATE_COOKIE);
  jar.delete(OAUTH_BUSINESS_COOKIE);
  jar.delete(OAUTH_ACCOUNTS_COOKIE);

  assertOAuthStateMatch(expected, input.state);
  assertOAuthContext(
    { businessId, userId },
    { businessId: input.businessId, userId: input.userId },
  );
  if (!businessId) {
    throw new AccountingError("OAuth session missing business context", {
      code: "oauth_business_missing",
      retryable: false,
      status: 400,
    });
  }
  return { businessId, accountsServer };
}

export async function exchangeZohoCode(input: {
  code: string;
  accountsServer: string;
}): Promise<ZohoTokenResponse> {
  assertZohoConfigured();
  const { clientId, clientSecret, redirectUri } = getZohoOAuthConfig();
  return exchangeZohoAuthorizationCode({
    accountsServer: input.accountsServer,
    code: input.code,
    clientId,
    clientSecret,
    redirectUri,
  });
}

export async function refreshZohoToken(input: {
  accountsServer: string;
  refreshToken: string;
}): Promise<ZohoTokenResponse> {
  assertZohoConfigured();
  const { clientId, clientSecret } = getZohoOAuthConfig();
  return refreshZohoAccessToken({
    accountsServer: input.accountsServer,
    refreshToken: input.refreshToken,
    clientId,
    clientSecret,
  });
}

export async function revokeZohoToken(input: {
  accountsServer: string;
  refreshToken: string;
}): Promise<void> {
  await revokeZohoRefreshToken({
    accountsServer: input.accountsServer,
    token: input.refreshToken,
  });
}
