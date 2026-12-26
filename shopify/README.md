# Threadflo inside Shopify

`extensions/online-agent` is a **theme block** (an "app embed") with two parts, each with its own switch in Threadflo: the chat on a shop's own pages ([docs/agents/online-agent.md](../docs/agents/online-agent.md)) and the box for a piece that is sold out ([docs/agents/sold-out-pieces.md](../docs/agents/sold-out-pieces.md)). It has not been published yet, and these steps have not been tried.

## Before a merchant can install our app

Shopify asks a custom app like ours for a list of the internet addresses it calls from, before a store outside our own organisation can install it. For apps created after 20 November 2026 this applies now, and from 1 January 2027 to every custom app ([Shopify](https://shopify.dev/docs/apps/build/dev-dashboard/ip-allowlist)). Our settings were added on 21 December 2026, so assume it applies. A founder does this once, in the Shopify Dev Dashboard:

1. Open the Threadflo app → **Settings** → **IP allowlist** → **Create policy**.
2. Under Network access choose **Allow some external requests**, then **Add rule** → cloud provider ranges → **AWS**, service **EC2**, region **Asia Pacific (Singapore), ap-southeast-1**.
3. Assign the Threadflo app, set Enforcement to **Enforced**, save, and wait until it says all changes are applied (up to 30 minutes).

Why that region: the merchant app runs in Vercel's `sin1`. On 25 and 26 December 2026 all 203 calls our server made to the database in 24 hours came from Amazon in Singapore. Vercel does not promise its addresses, so if a connected shop suddenly reads "Shopify is not letting Threadflo read this yet", check this list first: Shopify refuses other addresses with a 403. Amazon's range also holds other companies' servers. A list of our own addresses is safer and needs Vercel's Static IPs, $100 a month.

## The theme block

It belongs to Threadflo's existing Shopify app, the one whose client id is in `SHOPIFY_CLIENT_ID`. Publishing is done by a founder signed in to Shopify:

```sh
cd shopify
npx @shopify/cli@latest app config link    # choose the Threadflo app. This copies its present settings into shopify.app.toml
```

Then add this to `shopify.app.toml`, unless it is already there. It names the one server the block talks to, and WhatsApp, so the shopper gets no "you are leaving" warning:

```toml
[network_access]
allowed_sources = ["https://app.threadflo.in"]
allowed_navigation_hosts = ["wa.me"]
```

```sh
npx @shopify/cli@latest app deploy         # publishes the block with those settings
```

Since 8 December 2026 Shopify refuses to publish a block without `allowed_sources`, and from 1 January 2027 no store outside our own organisation can install the app without it ([Shopify](https://shopify.dev/docs/apps/build/security/storefront/declare-network-access)). Shopify's dashboard can go on asking for it for up to a day after it is published.

**Link first, always.** A deploy also publishes the settings in `shopify.app.toml`, so a file written by hand could change the app's permissions or sign-in address.

After that, every shop with the app installed finds **Online agent** under Theme settings → App embeds, switched off. Threadflo cannot switch it on, and never edits a theme.

`assets/agent.js` and `assets/sold-out.js` are written by hand, with no build step. Shopify suggests at most 10 KB compressed for each; they are 8 and 9. The second loads only on a product page where something is sold out, or for a shopper who asked for something before. The address they talk to, `https://app.threadflo.in/api/`, is at the top of each file.
