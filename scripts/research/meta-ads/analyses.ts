/** Fixture-backed research helpers. Candidate evidence only; never merges products or books expenses. */
export type ProductCandidate = { id: string; handle?: string; sku?: string; retailer_id?: string };
export function productLinkage(creatives: Array<Record<string, any>>, products: ProductCandidate[]) {
  const links: Array<{ creative_id: string; url: string; handle: string; candidate_ids: string[]; classification: string }> = [];
  let dynamic = 0, carousel = 0;
  for (const creative of creatives) {
    if (creative.product_set_id) dynamic++;
    const children = creative.object_story_spec?.link_data?.child_attachments ?? [];
    if (children.length > 1) carousel++;
    const urls = new Set<string>([creative.link_url, creative.object_story_spec?.link_data?.link, ...children.map((x: any) => x.link)].filter(Boolean));
    for (const url of urls) {
      const match = new URL(url).pathname.match(/^\/products\/([^/]+)\/?$/);
      if (!match) continue;
      const handle = decodeURIComponent(match[1]);
      const candidates = products.filter((p) => p.handle === handle);
      links.push({ creative_id: creative.id, url, handle, candidate_ids: candidates.map((p) => p.id), classification: candidates.length === 1 ? "unique_candidate" : candidates.length ? "ambiguous" : "unmatched" });
    }
  }
  return { links, dynamic_product_set_creatives: dynamic, multi_product_creatives: carousel, automatic_merges: 0, spend_allocated_to_creative_products: false };
}

export function billingOverlap(spend: { currency: string; since: string; until: string; amount: number }, bill: { currency: string; since: string; until: string; amount: number; tax?: number; credit?: number }) {
  const overlapping = spend.since <= bill.until && spend.until >= bill.since;
  return { overlapping, same_currency: spend.currency === bill.currency, duplicate_cost_risk: overlapping && spend.currency === bill.currency,
    spend_evidence: spend.amount, billed_evidence: bill.amount, tax: bill.tax ?? null, credit: bill.credit ?? null,
    independent_addition_permitted: false, reconciliation_required: true };
}

/** A UTM campaign reference is evidence of a possible association, never proof of attribution. */
export function campaignReferences(creatives: Array<Record<string, any>>, campaignIds: Set<string>) {
  return creatives.filter((c) => c.link_url).map((c) => {
    const u = new URL(c.link_url), reference = u.searchParams.get("utm_campaign");
    return { creative_id: c.id, reference, known_campaign_candidate: reference !== null && campaignIds.has(reference), verified_sale: false };
  });
}
