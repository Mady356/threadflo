/**
 * Two questions Sidekick may ask Threadflo. A TRIAL: written from Shopify's page, never run. Both only read.
 * Shape: https://shopify.dev/docs/apps/build/sidekick/build-app-data ("Write your JavaScript module", "Authentication").
 */
const CARD = "https://app.threadflo.in/api/shopify-card";

async function ask(question) {
  const token = await shopify.auth.idToken();
  const answer = await fetch(CARD, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(question) });
  if (!answer.ok) return { results: [], note: "Threadflo has nothing for this shop." };
  const { products, more } = await answer.json();
  if (!products.length) return { results: [], more };
  // Threadflo gives no names. Shopify's own list has them.
  const named = await fetch("shopify:admin/api/graphql.json", { method: "POST", body: JSON.stringify({ query: "query Names($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id title } } }", variables: { ids: products.map(one => one.product) } }) }).then(response => response.json()).catch(() => null);
  const titles = new Map((named?.data?.nodes ?? []).filter(Boolean).map(one => [one.id, one.title]));
  return { results: products.map(one => ({ ...one, title: titles.get(one.product) ?? null })), more };
}

export default () => {
  shopify.tools.register("products_with_karigar", () => ask({ withKarigar: true }));
  shopify.tools.register("pieces_of_product", ({ product_id }) => ask({ product: product_id }));
};
