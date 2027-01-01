/**
 * The adverts that are running, what each spent yesterday, and the product page it opens. For "Adverts for sold-out pieces" only.
 *
 * The only requests built here are two, both GET, both with ads_read: <account>/insights and <account>/ads. Nothing here can pause,
 * change or make an advert, and nothing is asked about audiences or people.
 *
 * Field names checked on Meta's own pages on 1 January 2027 (version 27.0), not on a real account. Under
 * https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ :
 * ad-account/insights (level, date_preset, ad_id, spend, account_currency, date_start), ad-account/ads (effective_status), adgroup (name, adset,
 * creative), ad-campaign (end_time), ad-creative (object_story_spec, asset_feed_spec, object_url, product_set_id, and link and child_attachments
 * in its examples). Under https://developers.facebook.com/docs/marketing-api/reference/ : ad-creative-object-story-spec, ad-creative-link-data,
 * ad-creative-video-data (call_to_action). asset_feed_spec's link_urls and website_url: .../marketing-api/ad-creative/asset-feed-spec.
 * Pages of an answer (limit, after, paging.cursors, paging.next): https://developers.facebook.com/docs/graph-api/using-graph-api#paging
 */
export type AdvertEdge = "insights" | "ads";
export type AdvertGet = <T>(edge: AdvertEdge, params: Record<string, string>) => Promise<T>;
export type Advert = { id: string; day: string; name: string; spend: string; currency: string; host: string; handle: string };

/** At most this many questions in one read: 5 pages of spending, then 10 of adverts. What lies beyond is left out, never guessed. */
export const MOST_CALLS = { insights: 5, ads: 10 } as const;
export const SPENT: Record<string, string> = { level: "ad", date_preset: "yesterday", fields: "ad_id,spend,account_currency,date_start", limit: "100" };
export const RUNNING: Record<string, string> = { effective_status: JSON.stringify(["ACTIVE"]), limit: "50",
  fields: "id,name,adset{end_time},creative{object_url,product_set_id,object_story_spec{link_data{link,child_attachments{link}},video_data{call_to_action}},asset_feed_spec{link_urls}}" };

type Page<T> = { data?: T[]; paging?: { cursors?: { after?: string }; next?: string } };
type Spent = { ad_id?: string; spend?: string; account_currency?: string; date_start?: string };
type Creative = { object_url?: string; product_set_id?: string; asset_feed_spec?: { link_urls?: { website_url?: string }[] };
  object_story_spec?: { link_data?: { link?: string; child_attachments?: { link?: string }[] }; video_data?: { call_to_action?: { value?: { link?: string } } } } };
type Running = { id?: string; name?: string; adset?: { end_time?: string }; creative?: Creative };

async function all<T>(get: AdvertGet, edge: AdvertEdge, params: Record<string, string>): Promise<T[]> {
  const found: T[] = [];
  let after = "";
  for (let call = 0; call < MOST_CALLS[edge]; call += 1) {
    const page = await get<Page<T>>(edge, { ...params, ...(after && { after }) }), next = page.paging?.next ? page.paging.cursors?.after : undefined;
    found.push(...(Array.isArray(page.data) ? page.data : []));
    if (!next || next === after) break;
    after = next;
  }
  return found;
}

export const plainHost = (host: string) => host.toLowerCase().replace(/^www\./, "");
/** The product page an address opens: ".../products/<handle>", whatever follows a question mark. Null for any other address. */
export function productPage(address: string): { host: string; handle: string } | null {
  try {
    const url = new URL(address), found = /\/products\/([^/]+)\/?$/.exec(url.pathname), handle = found && decodeURIComponent(found[1]).toLowerCase();
    return handle && handle.length <= 255 && ["https:", "http:"].includes(url.protocol) ? { host: plainHost(url.hostname), handle } : null;
  } catch { return null; }
}
/** The one product an advert is for. Null when it opens several, something else as well, or a whole catalogue, or Meta does not say. */
export function advertFor(creative: Creative | undefined): { host: string; handle: string } | null {
  if (!creative || creative.product_set_id) return null;
  const story = creative.object_story_spec, links = [creative.object_url, story?.link_data?.link, ...(story?.link_data?.child_attachments ?? []).map(one => one.link), story?.video_data?.call_to_action?.value?.link,
    ...(creative.asset_feed_spec?.link_urls ?? []).map(one => one.website_url)].filter((link): link is string => Boolean(link));
  const pages = links.map(productPage), [first] = pages;
  return first && pages.every(page => page?.host === first.host && page.handle === first.handle) ? first : null;
}

export async function readRunningAdverts(get: AdvertGet, now = new Date()): Promise<Advert[]> {
  const spent = new Map<string, { day: string; spend: string; currency: string }>();
  for (const row of await all<Spent>(get, "insights", SPENT))
    if (/^\d{1,40}$/.test(row.ad_id ?? "") && /^\d{1,11}(\.\d+)?$/.test(row.spend ?? "") && Number(row.spend) > 0 && row.account_currency === "INR" && /^\d{4}-\d{2}-\d{2}$/.test(row.date_start ?? ""))
      spent.set(row.ad_id!, { day: row.date_start!, spend: row.spend!, currency: row.account_currency });
  // Nothing was spent, so there is nothing to say of any advert.
  if (!spent.size) return [];
  const found = new Map<string, Advert>();
  for (const ad of await all<Running>(get, "ads", RUNNING)) {
    const money = ad.id ? spent.get(ad.id) : undefined, page = money ? advertFor(ad.creative) : null, ends = Date.parse(ad.adset?.end_time ?? "");
    // An advert whose dates are over can still be called active.
    if (!money || !page || (ends > 0 && ends <= now.getTime())) continue;
    found.set(ad.id!, { id: ad.id!, ...money, name: [...(ad.name ?? "").trim()].slice(0, 200).join("") || "Advert", ...page });
  }
  return [...found.values()];
}
