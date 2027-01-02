/**
 * Pieces in the shop and with a karigar, on Shopify's product page. A TRIAL: written from Shopify's pages, never run.
 * It sends the product's id and Shopify's own signed token to Threadflo, and nothing else. It changes nothing.
 * Shape: https://shopify.dev/docs/api/admin-extensions/2026-10 ("Get data from a different domain", "Admin block").
 */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

const THREADFLO = "https://app.threadflo.in";

export default async () => { render(<PiecesCard />, document.body); };

const pieces = n => `${n} ${n === 1 ? "pc" : "pcs"}`;
const day = iso => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
function shopWords(found) {
  if (found.inShop === null) return "Not counted yet";
  return pieces(found.inShop) + (found.noSize ? ` · ${found.noSize} more with no size or colour written` : "");
}
function karigarWords(found) {
  if (found.withKarigar === null || (!found.withKarigar && found.maybeMore)) return "Not known";
  if (!found.withKarigar) return "None";
  return `${pieces(found.withKarigar)}${found.maybeMore ? " or more" : ""} · ${found.due ? `due ${day(found.due)}` : "no due date"}`;
}

function PiecesCard() {
  const product = shopify.data.selected?.[0]?.id;
  const [found, setFound] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let here = true;
    setFound(null); setFailed(false);
    (async () => {
      const token = await shopify.auth.idToken();
      const answer = await fetch(`${THREADFLO}/api/shopify-card`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ product }) });
      if (!answer.ok) throw new Error("refused");
      const { products } = await answer.json();
      if (here) setFound(products[0]);
    })().catch(() => { if (here) setFailed(true); });
    return () => { here = false; };
  }, [product]);

  return (
    <s-admin-block heading="Threadflo">
      <s-stack direction="block" gap="base">
        {failed ? <s-text>Nothing from Threadflo for this shop.</s-text>
          : !found ? <s-text>Looking…</s-text>
          : !found.matched ? <s-text>This product is not matched to an item in Threadflo.</s-text>
          : <>
              <s-text>In the shop: {shopWords(found)}</s-text>
              <s-text>With a karigar: {karigarWords(found)}</s-text>
              {found.matched < found.choices ? <s-text>{found.matched} of {found.choices} choices are matched in Threadflo. The rest are not counted here.</s-text> : null}
            </>}
        <s-link href={`${THREADFLO}/more/products`} target="_blank">Open in Threadflo</s-link>
      </s-stack>
    </s-admin-block>
  );
}
