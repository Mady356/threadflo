"use client";
import { useState } from "react";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { ConnectField, Heading, Notice, Value } from "./parts";

const PROVIDERS = {
  shopify: {
    name: "Shopify", node: "3051:145", action: "Continue to Shopify",
    reads: [["Products", "Designs, colourways, prices"], ["Orders", "Orders and returns"], ["Stock", "Quantity by location"]],
    notice: ["Your store is not changed", "Threadflo asks Shopify for read access only. You sign in on Shopify\u2019s page; Threadflo never sees your password."],
  },
  razorpay: {
    name: "Razorpay", node: "3051:243", action: "Continue to Razorpay",
    reads: [["Payments", "Amount, method, status"], ["Settlements", "Bank payouts and fees"], ["Refunds", "Refunds and disputes"]],
    notice: ["No money can be moved", "Threadflo asks Razorpay for read access only. It cannot take payments, refund or change settings."],
  },
} as const;

/**
 * Connect Shopify (Figma 3051:145) and Connect Razorpay (Figma 3051:243).
 * Neither provider has a merchant sign-in in this app yet, so the action stays
 * disabled and the screen says so. Nothing is stored from this screen.
 */
export function ProviderConnect({ provider }: { provider: keyof typeof PROVIDERS }) {
  const p = PROVIDERS[provider];
  const [store, setStore] = useState("");
  return (
    <MoreSurface
      title={p.name}
      back="/more/integrations"
      node={p.node}
      operationalHeader
      className="cx-screen"
      footer={<Button variant="primary" disabled>{p.action}</Button>}
    >
      <Notice tone="attention" title="Not available yet">
        {p.name} sign-in is not switched on in Threadflo yet. Nothing is connected from this screen.
      </Notice>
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
      <Notice title={p.notice[0]}>{p.notice[1]}</Notice>
    </MoreSurface>
  );
}
