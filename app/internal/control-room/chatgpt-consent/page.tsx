import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Screen } from "@/components/threadflo/ui";
import { getHostedFounder } from "@/lib/observability/engineering-access";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { hqChatGptConsentPath, isHqChatGptAuthorizationId } from "@/lib/observability/hosted-hq-chatgpt-config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Connect ChatGPT | Threadflo",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function authorizationId(value: unknown) {
  if (!isHqChatGptAuthorizationId(value)) notFound();
  return value;
}

function invalidConsent(reason: string): never {
  console.warn("HQ OAuth consent refused", reason);
  notFound();
}

function callback(url: string) {
  const expected = process.env.THREADFLO_HQ_CHATGPT_CALLBACK ?? "";
  const target = new URL(url);
  if (!/^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/.test(expected) ||
      target.origin + target.pathname !== expected || target.hash || target.username || target.password)
    invalidConsent("callback");
  return target.href;
}

async function authorization(value: string) {
  const config = hostedHqConfig();
  const owner = process.env.THREADFLO_HQ_CHATGPT_OWNER_ID;
  const client = process.env.THREADFLO_HQ_CHATGPT_CLIENT_ID;
  if (!config || config.pilot || !owner || !client || process.env.THREADFLO_HQ_CHATGPT_READER === "1") notFound();
  const founder = await getHostedFounder();
  if (!founder) {
    const next = hqChatGptConsentPath + "?" + new URLSearchParams({ authorization_id: value });
    redirect("/login?" + new URLSearchParams({ next }));
  }
  if (founder.id !== owner) notFound();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(value);
  if (error || !data) invalidConsent("authorization_details");
  if ("redirect_url" in data) redirect(callback(data.redirect_url));
  const scopes = data.scope.trim().split(/\s+/);
  if (data.authorization_id !== value) invalidConsent("authorization_id");
  if (data.client.id !== client) invalidConsent("client");
  if (data.user.id !== owner) invalidConsent("founder");
  if (data.redirect_uri !== process.env.THREADFLO_HQ_CHATGPT_CALLBACK) invalidConsent("registered_callback");
  if (!scopes.includes("openid") || scopes.some(scope => !["openid", "offline_access"].includes(scope)))
    invalidConsent("scope");
  return supabase;
}

async function decide(form: FormData) {
  "use server";
  const value = authorizationId(form.get("authorization_id"));
  const decision = form.get("decision");
  if (decision !== "approve" && decision !== "deny") notFound();
  const supabase = await authorization(value);
  const { data, error } = decision === "approve"
    ? await supabase.auth.oauth.approveAuthorization(value, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(value, { skipBrowserRedirect: true });
  if (error || !data) invalidConsent("provider_consent");
  redirect(callback(data.redirect_url));
}

export default async function Page({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const value = authorizationId((await searchParams).authorization_id);
  await authorization(value);
  return <Screen title="Connect ChatGPT" detail>
    <form action={decide} className="tf-auth-fields">
      <p>Allow your ChatGPT connection to find and read HQ sessions you own or participate in.</p>
      <p>You can disconnect the app in ChatGPT at any time. Decisions and other changes still require the Control Room.</p>
      <input type="hidden" name="authorization_id" value={value} />
      <div className="tf-auth-footer">
        <button type="submit" className="tf-button tf-primary" name="decision" value="approve">Allow read access</button>
        <button type="submit" className="tf-button" name="decision" value="deny">Cancel</button>
      </div>
    </form>
  </Screen>;
}
