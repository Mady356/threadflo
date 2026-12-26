"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";

/** One line on an item, for what shoppers asked for on the shop's own website while it was sold out. Nothing at all when nobody did. Figma 3218:4682. */
export function ItemAsked({ product }: { product: string }) {
  const on = Boolean(useWorkspaceBootstrap().data?.askedOnline), [found, setFound] = useState<{ product: string; line: string; variant: string } | null>(null);
  useEffect(() => {
    if (!on) return; const abort = new AbortController();
    // Off, refused and nothing to say all look the same here: the page shows what it showed before.
    fetch(`/api/online-agent/sold-out?item=${encodeURIComponent(product)}`, { cache: "no-store", credentials: "include", signal: abort.signal }).then((r) => (r.ok ? r.json() : null)).then((body) => { if (!abort.signal.aborted) setFound(body?.result ? { product, ...body.result } : null); }, () => undefined);
    return () => abort.abort();
  }, [on, product]);
  if (!on || found?.product !== product) return null;
  return <Link className="more-menu-row" prefetch={false} href={`/more/integrations/shopify/online-agent?view=soldout:${found.variant}&return=${encodeURIComponent(`/more/products/${product}`)}`}>
    <span><strong>Asked for online</strong><small>{found.line}</small></span><span aria-hidden="true">›</span>
  </Link>;
}
