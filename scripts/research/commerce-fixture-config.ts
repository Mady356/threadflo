import { createHmac } from "node:crypto";

export const commerceFixtureAppIds = {
  RESEARCH_SHOPIFY_CLIENT_ID: "threadflo-fixture-shopify",
  RESEARCH_RAZORPAY_CLIENT_ID: "threadflo-fixture-razorpay",
};
export const commerceFixtureAppSecrets = {
  RESEARCH_SHOPIFY_CLIENT_SECRET: "synthetic-shopify-client-secret",
  RESEARCH_RAZORPAY_CLIENT_SECRET: "synthetic-razorpay-client-secret",
};

export const fixtureShopHost = "cotton-house-fixture.myshopify.com";
export const secondFixtureShopHost = "silk-room-fixture.myshopify.com";
export const commerceFixtureCode = "synthetic-commerce-approval";

export function signedFixtureShopifyCallback(state: string, host: string, code = commerceFixtureCode, timestamp = Math.floor(Date.now() / 1000)) {
  const query = new URLSearchParams({ code, shop: host, state, timestamp: String(timestamp), host: Buffer.from(host + "/admin").toString("base64url") });
  query.sort();
  query.set("hmac", createHmac("sha256", commerceFixtureAppSecrets.RESEARCH_SHOPIFY_CLIENT_SECRET).update(query.toString().replaceAll("+", "%20")).digest("hex"));
  return query;
}

export function commerceFixtureConsent(provider: string, state: string, redirectUri: string, host?: string) {
  const url = new URL(redirectUri);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  if (provider === "shopify.research" && (host === fixtureShopHost || host === secondFixtureShopHost)) {
    url.search = signedFixtureShopifyCallback(state, host).toString();
  } else if (provider === "razorpay.research") {
    url.search = new URLSearchParams({ state, code: commerceFixtureCode }).toString();
  } else return null;
  return url.pathname + url.search;
}
