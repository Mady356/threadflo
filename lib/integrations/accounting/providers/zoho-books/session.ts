import { decryptSecret, encryptSecret } from "../../crypto";
import { AccountingError } from "../../errors";
import { updateAccountingConnection } from "../../repository";
import type { AccountingConnection } from "../../types";
import { ZohoBooksClient } from "./client";
import { assertZohoRegionPair } from "./config";
import { refreshZohoToken } from "./oauth";
const refreshing = new Map<string, Promise<string>>();
/** Works before organization selection too. No token is returned to a browser. */
export async function zohoAccessToken(
  c: AccountingConnection,
): Promise<string> {
  if (!c.api_domain || !c.accounts_server)
    throw new AccountingError("Reconnect Zoho Books", {
      code: "reconnect_required",
      status: 409,
    });
  assertZohoRegionPair(c.accounts_server, c.api_domain);
  if (
    c.access_token_ciphertext &&
    Date.parse(c.access_token_expires_at || "") > Date.now() + 60_000
  )
    return decryptSecret(c.access_token_ciphertext);
  if (!c.encrypted_refresh_token)
    throw new AccountingError("Reconnect Zoho Books", {
      code: "reconnect_required",
      status: 409,
    });
  const active = refreshing.get(c.id);
  if (active) return active;
  const task = (async () => {
    const t = await refreshZohoToken({
      accountsServer: c.accounts_server!,
      refreshToken: decryptSecret(c.encrypted_refresh_token!),
    });
    assertZohoRegionPair(c.accounts_server!, t.api_domain || c.api_domain!);
    const patch = {
      access_token_ciphertext: encryptSecret(t.access_token),
      access_token_expires_at: new Date(
        Date.now() + t.expires_in * 1000,
      ).toISOString(),
      api_domain: t.api_domain || c.api_domain,
    };
    await updateAccountingConnection(c.id, patch);
    Object.assign(c, patch);
    return t.access_token;
  })();
  refreshing.set(c.id, task);
  try {
    return await task;
  } finally {
    refreshing.delete(c.id);
  }
}
export type ZohoApi = {
  get(
    path: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<Record<string, any>>;
  post(
    path: string,
    body: Record<string, unknown>,
    query?: Record<string, string | number | undefined>,
  ): Promise<Record<string, any>>;
  list(
    path: string,
    key: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<Record<string, any>[]>;
};
export function zohoApi(c: AccountingConnection): ZohoApi {
  const client = new ZohoBooksClient();
  const request = async (
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
    query?: Record<string, string | number | undefined>,
  ) => {
    if (!c.provider_organization_id)
      throw Error("Select the Zoho organization first");
    const run = async () =>
      client.request<Record<string, any>>({
        method,
        path,
        body,
        query,
        organizationId: c.provider_organization_id!,
        accessToken: await zohoAccessToken(c),
        apiDomain: c.api_domain!,
      });
    try {
      return await run();
    } catch (e) {
      if (e instanceof AccountingError && e.code === "auth_failed") {
        c.access_token_expires_at = null;
        return run();
      }
      throw e;
    }
  };
  return {
    get: (p, q) => request("GET", p, undefined, q),
    post: (p, b, q) => request("POST", p, b, q),
    list: async (path, key, query) => {
      const result: Record<string, any>[] = [];
      for (let page = 1; page <= 100; page++) {
        const body = await request("GET", path, undefined, {
          ...query,
          page,
          per_page: 200,
        });
        if (!Array.isArray(body[key]))
          throw Error("Zoho list response is incomplete");
        result.push(...body[key]);
        if (
          body.page_context?.has_more_page === false ||
          (!body.page_context && body[key].length < 200)
        )
          return result;
        if (
          !body.page_context ||
          typeof body.page_context.has_more_page !== "boolean"
        )
          throw Error("Zoho pagination could not be verified");
      }
      throw Error(
        "Zoho result exceeds the safe scan limit. Narrow the date range.",
      );
    },
  };
}
