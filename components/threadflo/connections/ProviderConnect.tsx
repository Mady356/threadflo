"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { ConnectField, DisconnectSheet, Heading, NavRow, Notice, Value, day, when } from "./parts";

type Connection = { accountId: string; accountName: string | null; connectedAt: string; connectedByYou: boolean; lastReadAt: string | null; lastError: string | null };
type Status = { configured: boolean; connection?: Connection | null };
const PROVIDERS = {
  shopify: {
    name: "Shopify", connectNode: "3051:145", connectedNode: "3051:188", action: "Continue to Shopify", account: "Store",
    // Exactly what lib/integrations/providers/shopify.ts reads today (SHOP_QUERY). Change this list only when that query changes.
    reads: [["Store", "Name and currency"], ["Products", "How many there are"], ["Locations", "How many there are"]],
    notice: ["Your store is not changed", "Threadflo asks Shopify for read access only. Shopify\u2019s page will list products, orders, stock and locations; today Threadflo reads only what is listed above. You sign in on Shopify\u2019s page; Threadflo never sees your password."],
    stops: "Threadflo removes its access in Shopify and stops reading your store. What was already read stays in Threadflo. Your Shopify store is not changed.",
  },
  razorpay: {
    name: "Razorpay", connectNode: "3051:243", connectedNode: undefined, action: "Continue to Razorpay", account: "Account",
    // Exactly what lib/integrations/providers/razorpay.ts reads today (check()).
    reads: [["Payments", "Date of the latest one"], ["Settlements", "Date of the latest one"]],
    notice: ["No money can be moved", "Threadflo asks Razorpay for read access only. It cannot take payments, refund or change settings."],
    stops: "Threadflo removes its access in Razorpay and stops reading your payments. What was already read stays in Threadflo. Your Razorpay account is not changed.",
  },
} as const;
const ERRORS: Record<string, string> = {
  authorization_cancelled: "You cancelled the sign-in. Nothing was connected.",
  extra_permissions: "The provider granted more than read access, so Threadflo refused the connection. Try again and allow reading only.",
  scope_missing: "Threadflo needs permission to read. Try again and allow it.",
  shop_invalid: "Enter your store address, like your-store.myshopify.com.",
  shop_mismatch: "Shopify answered for a different store. Check the store address and try again.",
  account_mismatch: "Razorpay answered for a different account. Try again.",
  invalid_callback: "The sign-in could not be verified. Try again.",
  oauth_state_invalid: "The sign-in expired or was opened in another browser. Try again.",
  oauth_business_mismatch: "You switched business or user during sign-in. Try again.",
  not_configured: "This sign-in is not switched on in Threadflo yet.",
};

/**
 * Shopify: connect (Figma 3051:145) and connected (Figma 3051:188).
 * Razorpay: connect (Figma 3051:243) and the same connected pattern.
 * Both are read-only. The owner signs in on the provider's own page.
 */
export function ProviderConnect({ provider, variantReview = false, onlineAgent = false }: { provider: keyof typeof PROVIDERS; variantReview?: boolean; onlineAgent?: boolean }) {
  const p = PROVIDERS[provider];
  const params = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [store, setStore] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; title: string; text: string } | null>(
    params.get("error") ? { tone: "error", title: `${p.name} was not connected`, text: ERRORS[params.get("error")!] || "The sign-in did not finish. Nothing was connected. Try again." } : null,
  );
  const load = useCallback(async () => {
    setLoadError("");
    const response = await fetch(`/api/integrations/${provider}/status`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setLoadError(body.error || `${p.name} could not be checked.`); return; }
    setStatus(body as Status);
  }, [provider, p.name]);
  useEffect(() => { void load(); }, [load]);

  const post = async (path: string) => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/integrations/${provider}/${path}`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      await load();
      return { ok: response.ok, error: body.error as string | undefined };
    } finally { setBusy(false); }
  };
  const read = async () => {
    const result = await post("read");
    setMessage(result.ok
      ? { tone: "success", title: "Read just now", text: `Threadflo can read from ${p.name}.` }
      : { tone: "error", title: `${p.name} could not be read`, text: result.error || "Try again." });
  };
  const surface = (node: string | undefined, footer: React.ReactNode, children: React.ReactNode) => (
    <MoreSurface title={p.name} back="/more/integrations" node={node} operationalHeader className="cx-screen" footer={footer}>
      {message ? <Notice tone={message.tone} title={message.title}>{message.text}</Notice> : null}
      {children}
      {confirm ? (
        <DisconnectSheet name={p.name} busy={busy} onClose={() => setConfirm(false)} onConfirm={async () => {
          const result = await post("disconnect");
          if (!result.ok) setMessage({ tone: "error", title: `${p.name} is still connected`, text: result.error || "Disconnect did not finish. Try again." });
          setConfirm(false);
        }}>{p.stops}</DisconnectSheet>
      ) : null}
    </MoreSurface>
  );
  if (loadError) return surface(undefined, null, <><Notice tone="error" title={`${p.name} could not be checked`}>{loadError}</Notice><Button onClick={() => void load()}>Retry</Button></>);
  if (!status) return surface(undefined, null, <p className="cx-status" role="status">Checking {p.name}…</p>);

  const connection = status.connection;
  if (connection)
    return surface(p.connectedNode, null, <>
      {connection.lastError
        ? <Notice tone="error" title="Needs attention">{connection.lastError}</Notice>
        : <Notice tone="success" title="Connected">Read access only. {connection.lastReadAt ? `Last read ${when(connection.lastReadAt)}.` : "Not read yet."}</Notice>}
      <Value label={p.account} value={connection.accountName && connection.accountName !== connection.accountId ? `${connection.accountName} · ${connection.accountId}` : connection.accountId} />
      <Value label="Access" value="Read only" />
      <Value label="Connected by" value={`${connection.connectedByYou ? "You" : "Owner or admin"} · ${day(connection.connectedAt)}`} />
      {provider === "shopify" && (variantReview || onlineAgent) ? <>
        <Heading>Next</Heading>
        {variantReview ? <NavRow title="Match products to items" href="/more/integrations/shopify-variants" /> : null}
        {onlineAgent ? <NavRow title="Online agent" href="/more/integrations/shopify/online-agent" /> : null}
      </> : null}
      <Heading>Manage</Heading>
      <Button loading={busy} onClick={() => void read()}>Read again now</Button>
      <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>
    </>);

  const ready = status.configured && (provider !== "shopify" || store.trim().length > 0);
  const href = provider === "shopify" ? `/api/integrations/shopify/connect?shop=${encodeURIComponent(store.trim())}` : "/api/integrations/razorpay/connect";
  return surface(p.connectNode,
    ready ? <a className="tf-button tf-action-primary tf-primary" href={href}>{p.action}</a> : <Button variant="primary" disabled>{p.action}</Button>, <>
    {status.configured ? null : <Notice tone="attention" title="Not available yet">{p.name} sign-in is not switched on in Threadflo yet. Nothing is connected from this screen.</Notice>}
    {provider === "shopify" ? (
      <ConnectField label="Store address">
        <input
          value={store}
          onChange={(event) => setStore(event.target.value)}
          placeholder="your-store.myshopify.com"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </ConnectField>
    ) : null}
    <Heading>Threadflo will read</Heading>
    {p.reads.map(([label, value]) => <Value key={label} label={label} value={value} />)}
    {provider === "shopify" && onlineAgent ? <Value label="Orders, once you turn on the online agent" value="Only pieces sold from its chat. No customer details" /> : null}
    <Notice title={p.notice[0]}>{p.notice[1]}</Notice>
  </>);
}
