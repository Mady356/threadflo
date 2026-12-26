"use client";
import { MoreSurface } from "./MoreSurface";
import { useMoreConnections } from "./MoreConnections";
import { Button } from "./ui";
import { Heading, Notice, RecordRow } from "./connections/parts";
import { useProviderStates, type ChannelState, type MetaState } from "./connections/useProviderStates";

const ZOHO_VALUE: Record<string, string> = {
  "Not connected": "Connect",
  "Setup unavailable": "Unavailable",
  "Setup incomplete": "Finish setup",
};
const META_VALUE: Record<MetaState, string> = {
  unavailable: "Unavailable",
  not_connected: "Connect",
  choose_account: "Choose account",
  connected: "Connected",
  expired: "Sign in again",
};
const CHANNEL_VALUE: Record<ChannelState, string> = {
  unavailable: "Not available yet",
  not_connected: "Connect",
  connected: "Connected",
  attention: "Needs attention",
};
/** Razorpay and Meta Ads stay out of the list until this server can connect them (founder, 25 December 2026).
 * One that is already connected still shows, so it can be disconnected. */
const offered = (state?: ChannelState | MetaState) => Boolean(state && state !== "unavailable");
/** Connections directory, Figma 3051:72: one list, status on the right. */
export function Connections() {
  const bridge = useMoreConnections();
  const providers = useProviderStates();
  // Accounting status decides the screen; if the other providers cannot be read they show as unavailable.
  const loading = bridge.loading || providers.loading;
  const error = bridge.error;
  const tally = bridge.rows.filter((row) => row.provider === "tally");
  const zoho = bridge.rows.find((row) => row.provider === "zoho_books");
  const meta = providers.data?.meta_ads, shopify = providers.data?.shopify, razorpay = providers.data?.razorpay, delhivery = providers.data?.delhivery, shiprocket = providers.data?.shiprocket;
  const retry = () => { bridge.retry(); providers.retry(); };
  return (
    <MoreSurface title="Connections" node="3051:72" operationalHeader className="cx-screen">
      {loading ? (
        <p className="cx-status" role="status">Checking connections…</p>
      ) : error ? (
        <>
          <Notice tone="error" title="Connections could not be checked">{error}</Notice>
          <Button onClick={retry}>Retry</Button>
        </>
      ) : (
        <>
          <Notice title="Read-only to start">Threadflo reads from these apps. Nothing is posted or changed unless you turn that on.</Notice>
          <section aria-label="Accounting">
            <Heading>Accounting</Heading>
            {tally.length ? tally.map((row) => (
              <RecordRow
                key={row.id}
                title="TallyPrime"
                detail={[row.company, row.deviceName].filter(Boolean).join(" · ") || "Threadflo Bridge"}
                value={row.statusLabel || "Check"}
                href={`/more/integrations/${encodeURIComponent(row.id)}?return=%2Fmore%2Fintegrations`}
              />
            )) : (
              <RecordRow title="TallyPrime" detail="On the shop's Windows computer" value="Connect" href="/more/integrations/tally" />
            )}
            <RecordRow
              title="Zoho Books"
              detail={zoho?.company || "Invoices and bills"}
              value={zoho ? ZOHO_VALUE[zoho.statusLabel] || zoho.statusLabel : "Unavailable"}
              href="/more/integrations/zoho"
            />
          </section>
          {providers.forwardBills ? <section aria-label="Purchases">
            <Heading>Purchases</Heading>
            <RecordRow title="Forward bills" detail="Send a bill on WhatsApp, get a draft purchase" value="Open" href="/more/integrations/forward-bills" />
          </section> : null}
          <section aria-label="Selling">
            <Heading>{offered(razorpay?.state) ? "Selling and payments" : "Selling"}</Heading>
            {providers.googleShop ? <RecordRow title="Google" detail="Show your stock to people nearby" value="Open" href="/more/integrations/google" /> : null}
            {providers.instagram ? <RecordRow title="Instagram" detail={providers.instagram.username ? `@${providers.instagram.username}` : providers.instagram.value === "Open" ? "Posts and reels" : "Posts, reels and buyers’ messages"} value={providers.instagram.value} href="/more/integrations/instagram" /> : null}
            <RecordRow title="Shopify" detail={shopify?.accountName || (providers.shopOrders ? "Orders, products and stock" : "Store name and product count")} value={CHANNEL_VALUE[shopify?.state || "unavailable"]} href="/more/integrations/shopify" />
            {offered(razorpay?.state) ? <RecordRow title="Razorpay" detail={razorpay?.accountName || "Latest payment and settlement dates"} value={CHANNEL_VALUE[razorpay?.state || "unavailable"]} href="/more/integrations/razorpay" /> : null}
          </section>
          <section aria-label="Shipping">
            <Heading>Shipping</Heading>
            <RecordRow title="Shiprocket" detail={shiprocket?.accountName || "Shipment count and latest status"} value={CHANNEL_VALUE[shiprocket?.state || "unavailable"]} href="/more/integrations/shiprocket" />
            <RecordRow title="Delhivery" detail={delhivery?.accountName || "Tracking for one waybill"} value={CHANNEL_VALUE[delhivery?.state || "unavailable"]} href="/more/integrations/delhivery" />
          </section>
          {offered(meta?.state) ? <section aria-label="Marketing">
            <Heading>Marketing</Heading>
            <RecordRow
              title="Meta Ads"
              detail={meta?.adAccountName || "Campaigns and spend"}
              value={META_VALUE[meta?.state || "unavailable"]}
              href="/more/integrations/meta-ads"
            />
          </section> : null}
        </>
      )}
    </MoreSurface>
  );
}
