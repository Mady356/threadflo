# Threadflo inside Shopify

`extensions/online-agent` is a **theme block** (an "app embed"): the button and chat on a shop's own pages. See [docs/agents/online-agent.md](../docs/agents/online-agent.md). It has not been published yet, and these steps have not been tried.

It belongs to Threadflo's existing Shopify app, the one whose client id is in `SHOPIFY_CLIENT_ID`. Publishing is done by a founder signed in to Shopify:

```sh
cd shopify
npx @shopify/cli@latest app config link    # choose the Threadflo app. This copies its present settings into shopify.app.toml
npx @shopify/cli@latest app deploy         # publishes the block with those settings
```

**Link first, always.** A deploy also publishes the settings in `shopify.app.toml`, so a file written by hand could change the app's permissions or sign-in address.

After that, every shop with the app installed finds **Online agent** under Theme settings → App embeds, switched off. Threadflo cannot switch it on, and never edits a theme.

`assets/agent.js` is written by hand, with no build step. Shopify suggests at most 10 KB compressed; it is 8. The address it talks to, `https://app.threadflo.in/api/shop-chat`, is at the top of the file.
