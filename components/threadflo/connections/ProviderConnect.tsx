"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { dayTime } from "@/lib/threadflo/online-orders";
import type { ShopifyNext } from "@/lib/threadflo/stock-differences";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { ConnectField, DisconnectSheet, Heading, NavRow, Notice, Value, day } from "./parts";
import { TellsRow } from "../agents/slots";

type LastRead = { ordersReadAt?: string | null; ordersComplete?: boolean; catalogueComplete?: boolean; linesLeft?: unknown };
type Connection = { accountId: string; accountName: string | null; connectedAt: string; connectedByYou: boolean; lastReadAt: string | null; lastError: string | null; needsSignIn?: boolean; scopes?: string[]; lastRead?: LastRead | null };
type Status = { configured: boolean; keeps?: boolean; connection?: Connection | null };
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
/** The same, once this server also stores the shop's orders, products and stock: exactly what lib/integrations/shopify/commerce-read.ts asks for, and what disconnect() removes. */
const COMMERCE = {
  connectNode: "3051:145", connectedNode: "3074:1686",
  reads: [["Store", "Name and currency"], ["Products", "Names, options and SKUs"], ["Orders", "Last 60 days, no customer details"], ["Stock", "Pieces available to sell"]],
  notice: ["Your store is not changed", "Threadflo asks Shopify for read access only. You sign in on Shopify\u2019s page; Threadflo never sees your password."],
  stops: "Threadflo removes its access in Shopify and stops reading your store. The orders and stock it read are removed from Threadflo. Your product list and matches stay, in case you connect again. Your Shopify store is not changed.",
} as const;
/** Razorpay, once Threadflo released any of the lines that need payments read (lib/server/connection-agents/readers/razorpay.ts). Until then it reads two dates, as above. */
const PAYMENTS = {
  connectNode: "3051:243", connectedNode: undefined,
  reads: [["Payments", "Amount, date, fee and how it was paid"], ["Refunds", "Amount, date and whether each went"], ["Questioned payments", "Amount, reason and date to answer by"], ["Sent to your bank", "Amount, date and reference"]],
  notice: ["No money can be moved", "Threadflo asks Razorpay for read access only. It cannot take payments, refund or change settings. Payments are read only when you turn on a line that needs them. No payer\u2019s name, phone number or e-mail address is kept."],
  stops: "Threadflo removes its access in Razorpay and stops reading your payments. What it read is removed from Threadflo. Your Razorpay account is not changed.",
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
  access_denied: "Shopify is not letting Threadflo read this yet. This is for Threadflo to fix, not you. Please tell us.",
};

const waiting = (n: number | null | undefined, to: string) => n === null || n === undefined ? undefined : `${n || "None"} to ${to}`;
/** What the owner did not allow. It is never reported as read. */
const notShared = (c: Connection) => ([["read_orders", "orders"], ["read_inventory", "stock"]] as const).filter(([scope]) => !c.scopes?.includes(scope)).map(([, name]) => name).join(" and ");

/** What a finished read brought, in the owner's words. */
function brought(c: Connection) {
  const missing = notShared(c);
  if (missing) return `Shopify has not shared your ${missing}. To bring them in, disconnect, connect again and allow it.`;
  if (c.lastRead?.ordersComplete === false) return "Your shop has more orders than one update could read. Read again to get the rest.";
  if (c.lastRead?.catalogueComplete === false) return "Your shop has more products than Threadflo can read yet. Please tell us.";
  return "Your orders, products and stock are up to date.";
}

/**
 * Shopify: connect (Figma 3051:145) and connected (Figma 3051:188, and 3074:1686 once orders and stock are read).
 * Razorpay: connect (Figma 3051:243) and the same connected pattern.
 * Both are read-only. The owner signs in on the provider's own page.
 */
export function ProviderConnect({ provider, variantReview = false, onlineAgent = false, commerce = false }: { provider: keyof typeof PROVIDERS; variantReview?: boolean; onlineAgent?: boolean; commerce?: boolean }) {
  const params = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const p = commerce ? { ...PROVIDERS[provider], ...COMMERCE } : provider === "razorpay" && status?.keeps ? { ...PROVIDERS.razorpay, ...PAYMENTS } : PROVIDERS[provider];
  const [loadError, setLoadError] = useState("");
  const [store, setStore] = useState("");
  // Kept apart: a read can take minutes, and the owner must be able to disconnect meanwhile. A read is refused once they do.
  const [busy, setBusy] = useState<{ read?: boolean; disconnect?: boolean }>({});
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; title: string; text: string } | null>(
    params.get("error") ? { tone: "error", title: `${p.name} was not connected`, text: ERRORS[params.get("error")!] || "The sign-in did not finish. Nothing was connected. Try again." } : null,
  );
  const [next, setNext] = useState<ShopifyNext | null>(null);
  const load = useCallback(async () => {
    setLoadError("");
    try {
      const response = await fetch(`/api/integrations/${provider}/status`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setLoadError(body.error || `${p.name} could not be checked.`); return null; }
      setStatus(body as Status);
      // The counts are extra. Without them the rows still open.
      if (commerce && body.connection) void fetch("/api/integrations/shopify/stock?next=1", { cache: "no-store" }).then(async (found) => setNext(found.ok ? await found.json() : null)).catch(() => setNext(null));
      return body as Status;
    } catch { setLoadError("The connection was lost. Try again."); return null; }
  }, [provider, p.name, commerce]);
  useEffect(() => { void load(); }, [load]);

  const post = async (path: "read" | "disconnect") => {
    setBusy((was) => ({ ...was, [path]: true })); setMessage(null);
    try {
      const response = await fetch(`/api/integrations/${provider}/${path}`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok, code: body.code as string | undefined, error: body.error as string | undefined, status: await load() };
    } catch { return { ok: false, code: undefined, error: path === "read" ? "The connection was lost. The update may still be finishing. Open this page again in a few minutes." : undefined, status: null }; }
    finally { setBusy((was) => ({ ...was, [path]: false })); }
  };
  const read = async () => {
    const result = await post("read"), got = result.status?.connection;
    if (result.code === "disconnected") return;
    setMessage(result.ok ? { tone: "success", title: "Read just now", text: commerce && got ? brought(got) : status?.keeps && got?.lastRead?.linesLeft ? "There is more to read than one update could bring. Read again to get the rest." : `Threadflo can read from ${p.name}.` }
      : got?.needsSignIn ? null : { tone: "error", title: `${p.name} could not be read`, text: result.error || "Try again." });
  };
  const unread = Boolean(commerce && status?.connection && !notShared(status.connection) && !status.connection.lastRead?.ordersReadAt && !status.connection.lastError);
  // The owner has just come back from Shopify, where they allowed this. The first read after signing in starts by itself, once.
  const first = useRef(false), signedIn = status?.connection, lastOrders = signedIn?.lastRead?.ordersReadAt;
  const due = Boolean(commerce && signedIn && !signedIn.lastError && !notShared(signedIn) && (!lastOrders || Date.parse(lastOrders) < Date.parse(signedIn.connectedAt)));
  useEffect(() => {
    if (first.current || !due || params.get("connected") !== "1") return;
    first.current = true;
    void read();
  });
  const surface = (node: string | undefined, footer: React.ReactNode, children: React.ReactNode) => (
    <MoreSurface title={p.name} back="/more/integrations" node={node} operationalHeader className="cx-screen" footer={footer}>
      {message ? <Notice tone={message.tone} title={message.title}>{message.text}</Notice> : null}
      {children}
      {confirm ? (
        <DisconnectSheet name={p.name} busy={Boolean(busy.disconnect)} onClose={() => setConfirm(false)} onConfirm={async () => {
          const result = await post("disconnect");
          if (!result.ok) setMessage({ tone: "error", title: `${p.name} is still connected`, text: result.error || "Disconnect did not finish. Try again." });
          setConfirm(false);
        }}>{p.stops}{provider === "shopify" && onlineAgent ? " What the online agent kept is deleted: its chats, and the numbers shoppers left for sold out pieces." : null}</DisconnectSheet>
      ) : null}
    </MoreSurface>
  );
  if (loadError) return surface(undefined, null, <><Notice tone="error" title={`${p.name} could not be checked`}>{loadError}</Notice><Button onClick={() => void load()}>Retry</Button></>);
  if (!status) return surface(undefined, null, <p className="cx-status" role="status">Checking {p.name}…</p>);

  const connection = status.connection, signIn = (shop: string) => provider === "shopify" ? `/api/integrations/shopify/connect?shop=${encodeURIComponent(shop)}` : "/api/integrations/razorpay/connect";
  if (connection)
    return surface(p.connectedNode, connection.needsSignIn ? <a className="tf-button tf-action-primary tf-primary" href={signIn(connection.accountId)}>Sign in to {p.name} again</a> : null, <>
      {connection.needsSignIn ? <Notice tone="error" title={`${p.name} sign-in ended`}>{p.name} no longer lets Threadflo read. What was read before is kept. Sign in again to keep it up to date.</Notice>
        : !connection.lastError ? <Notice tone="success" title="Connected">Read access only. {unread ? "Your orders, products and stock have not been read yet." : connection.lastReadAt ? `Last read ${dayTime(connection.lastReadAt, new Date()).replace(/^(?:Today|Yesterday)/, (word) => word.toLowerCase())}.` : "Not read yet."}</Notice>
        : message?.text === connection.lastError ? null : <Notice tone="error" title="Needs attention">{connection.lastError}</Notice>}
      <Value label={p.account} value={!commerce && connection.accountName && connection.accountName !== connection.accountId ? `${connection.accountName} · ${connection.accountId}` : connection.accountId} />
      <Value label="Access" value="Read only" />
      <Value label="Connected by" value={`${connection.connectedByYou ? "You" : "Owner or admin"} · ${day(connection.connectedAt)}`} />
      {provider === "shopify" && (commerce || variantReview || onlineAgent) ? <>
        <Heading>Next</Heading>
        {commerce ? <NavRow title="Online orders" status={waiting(next?.toSend, "send")} href="/sales/orders/online" /> : null}
        {variantReview ? <NavRow title="Match products to items" status={waiting(next?.toReview, "review")} href="/more/integrations/shopify-variants" /> : null}
        {commerce ? <NavRow title="Stock differences" status={next?.matched ? waiting(next.toCheck, "check") : undefined} href="/more/integrations/shopify/stock" /> : null}
        {commerce ? <NavRow title="Check a day’s orders" href="/more/integrations/shopify/check" /> : null}
        {onlineAgent ? <NavRow title="Online agent" href="/more/integrations/shopify/online-agent" /> : null}
      </> : null}
      <TellsRow connection={provider} heading={!(provider === "shopify" && (commerce || variantReview || onlineAgent))} />
      <Heading>Manage</Heading>
      {connection.needsSignIn ? null : <Button loading={Boolean(busy.read)} disabled={busy.disconnect} onClick={() => void read()}>{busy.read && commerce ? "Reading… this can take a few minutes" : unread ? "Read now" : "Read again now"}</Button>}
      <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>
    </>);

  const ready = status.configured && (provider !== "shopify" || store.trim().length > 0);
  return surface(p.connectNode,
    ready ? <a className="tf-button tf-action-primary tf-primary" href={signIn(store.trim())}>{p.action}</a> : <Button variant="primary" disabled>{p.action}</Button>, <>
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
    {provider === "shopify" && onlineAgent && !commerce ? <Value label="Orders, once you turn on the online agent" value="Only pieces sold from its chat. No customer details" /> : null}
    <Notice title={p.notice[0]}>{p.notice[1]}</Notice>
  </>);
}
