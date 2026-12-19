/**
 * SYNTHETIC Meta Graph / Marketing API simulator for the meta.ads research adapter.
 * Response shapes follow Meta's documented Graph API envelopes ({data, paging}, {error:{code,error_subcode}}),
 * but every business, account, campaign, creative and metric is generated. Nothing here is real merchant data.
 * Where Meta's behaviour is undocumented (small-cell suppression thresholds, exact CDN URLs) the simulator
 * models a plausible behaviour and says so; experiments built on it are "synthetic verified", never "live verified".
 */
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { RawResponse, Transport } from "../../../lib/research/http";

type Obj = Record<string, any>;
const enc = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
const json = (status: number, body: unknown, headers: Record<string, string> = {}): RawResponse => ({ status, headers: { "content-type": "application/json", ...headers }, bytes: enc(body) });
const err = (code: number, message: string, sub?: number, status = 400, headers: Record<string, string> = {}) =>
  json(status, { error: { message, type: code === 190 ? "OAuthException" : "FacebookApiException", code, ...(sub ? { error_subcode: sub } : {}), fbtrace_id: "SYNTHETIC" } }, headers);
const h = (s: string) => parseInt(createHash("sha256").update(s).digest("hex").slice(0, 8), 16) / 2 ** 32;
const DAY = 86_400_000;
export const dayStr = (offsetDays: number, now = Date.now()) => new Date(now - offsetDays * DAY).toISOString().slice(0, 10);

/** A valid 1×1 PNG plus a per-image tEXt chunk, so exact byte/checksum tests use real image bytes. */
export function syntheticPng(tag: string) {
  const chunk = (name: string, payload: Buffer) => {
    const data = Buffer.concat([Buffer.from(name), payload]);
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(payload.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, data, checksum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("tEXt", Buffer.from(`Comment\0SYNTHETIC-AD-IMAGE:${tag}`)),
    chunk("IDAT", deflateSync(Buffer.from([0, 0xff, 0, 0x80, 0xff]))), chunk("IEND", Buffer.alloc(0))]);
}

const AGES = [["18-24", 0.18], ["25-34", 0.36], ["35-44", 0.24], ["45-54", 0.13], ["55-64", 0.06], ["65+", 0.03]] as const;
const GENDERS = [["female", 0.71], ["male", 0.27], ["unknown", 0.02]] as const;
const COUNTRIES = [["IN", 0.9], ["AE", 0.06], ["US", 0.04]] as const;
const REGIONS = [["Maharashtra", 0.34], ["Karnataka", 0.22], ["Delhi", 0.2], ["Tamil Nadu", 0.16], ["Telangana", 0.08]] as const;
const PLACEMENTS = [["facebook|feed|android_smartphone", 0.22], ["facebook|feed|iphone", 0.08], ["instagram|feed|android_smartphone", 0.2], ["instagram|instagram_reels|android_smartphone", 0.24], ["instagram|instagram_stories|iphone", 0.14], ["audience_network|an_classic|android_smartphone", 0.08], ["facebook|feed|desktop", 0.04]] as const;
const DEVICES = [["mobile_app", 0.88], ["mobile_web", 0.07], ["desktop", 0.05]] as const;
export const SUPPRESS_BELOW_IMPRESSIONS = 40; // SIMULATED: Meta does not document a threshold

const OFFSITE = /^(offsite_conversion\.|omni_)/;
const REMOVED_WINDOWS = new Set(["7d_view", "28d_view"]); // removed 2026-01-12: requests return empty values

export interface SimCampaign { id: string; name: string; objective: string; kind: "sales" | "dpa" | "messaging" | "traffic"; status: string; daily_budget: string }

export class MetaAccountSim {
  campaigns: Obj[] = []; adsets: Obj[] = []; ads: Obj[] = []; creatives: Obj[] = []; videos: Obj[] = []; pages: Obj[] = []; pixels: Obj[] = []; activities: Obj[] = [];
  images = new Map<string, { meta: Obj; bytes: Buffer; host: string }>();
  catalog = { id: "", product_set_id: "", products: [] as Obj[] };
  constructor(readonly act: string, readonly business: { id: string; name: string }, readonly opts: { name: string; currency: string; tz: string; seed: number; status?: number }) {
    const n = act.slice(4), id = (k: number) => `${n}${String(k).padStart(4, "0")}`;
    this.pages.push({ id: `1${n}`, name: `${opts.name} Page (SIMULATED)`, category: "Clothing store", link: `https://www.facebook.com/synthetic.${n}` });
    this.pixels.push({ id: `2${n}`, name: `${opts.name} dataset`, creation_time: "2025-02-01T10:00:00+0530", last_fired_time: new Date().toISOString(), is_unavailable: false, data_use_setting: "ADVERTISING_AND_ANALYTICS" });
    this.catalog = { id: `3${n}`, product_set_id: `4${n}`, products: [1, 2, 3, 4].map((k) => ({ id: `5${n}${k}`, retailer_id: `shopify_IN_81${k}0_44${k}0`, handle: ["silk-saree-red", "cotton-kurta-blue", "linen-dupatta", "banarasi-saree-gold"][k - 1] })) };
    const kinds: SimCampaign["kind"][] = ["sales", "dpa", "messaging", "traffic"];
    kinds.forEach((kind, ci) => {
      const cid = id(100 + ci);
      this.campaigns.push({ id: cid, account_id: n, name: `SYN ${kind} campaign`, objective: kind === "messaging" ? "OUTCOME_ENGAGEMENT" : kind === "traffic" ? "OUTCOME_TRAFFIC" : "OUTCOME_SALES", status: ci === 3 ? "PAUSED" : "ACTIVE", configured_status: ci === 3 ? "PAUSED" : "ACTIVE", effective_status: ci === 3 ? "PAUSED" : "ACTIVE",
        buying_type: "AUCTION", bid_strategy: "LOWEST_COST_WITHOUT_CAP", daily_budget: String(50000 + ci * 10000), budget_remaining: "12000", special_ad_categories: [], start_time: "2026-01-05T00:00:00+0530", created_time: "2026-01-04T12:00:00+0530", updated_time: "2026-06-01T09:00:00+0530" });
      for (let si = 0; si < 2; si++) {
        const sid = id(200 + ci * 10 + si);
        this.adsets.push({ id: sid, account_id: n, campaign_id: cid, name: `SYN ${kind} set ${si + 1}`, status: "ACTIVE", effective_status: ci === 3 ? "CAMPAIGN_PAUSED" : "ACTIVE", billing_event: "IMPRESSIONS",
          optimization_goal: kind === "messaging" ? "CONVERSATIONS" : kind === "traffic" ? "LANDING_PAGE_VIEWS" : "OFFSITE_CONVERSIONS", destination_type: kind === "messaging" ? (si ? "MESSENGER" : "WHATSAPP") : "WEBSITE",
          promoted_object: kind === "dpa" ? { product_catalog_id: this.catalog.id, product_set_id: this.catalog.product_set_id } : kind === "sales" ? { pixel_id: this.pixels[0].id, custom_event_type: "PURCHASE" } : { page_id: this.pages[0].id },
          targeting: { age_min: 21, age_max: 55, genders: [], geo_locations: { countries: ["IN"] }, custom_audiences: si ? [{ id: `9${n}`, name: "SYN past purchasers (audience config, no members)" }] : undefined, publisher_platforms: ["facebook", "instagram"] },
          attribution_spec: [{ event_type: "CLICK_THROUGH", window_days: 7 }, { event_type: "VIEW_THROUGH", window_days: 1 }], start_time: "2026-01-05T00:00:00+0530", created_time: "2026-01-04T12:00:00+0530", updated_time: "2026-06-01T09:00:00+0530" });
        for (let ai = 0; ai < 2; ai++) {
          const k = ci * 4 + si * 2 + ai, aid = id(300 + k), crid = id(400 + k), product = this.catalog.products[k % 4];
          const hash = createHash("md5").update(`${act}:${k}`).digest("hex"); // SIMULATED: Meta's hash algorithm is not documented
          const host = k === 15 ? "scontent-sin6-1.xx.fbcdn.net" : "scontent.xx.fbcdn.net";
          this.images.set(hash, { meta: { hash, id: `${n}:${hash}`, name: `syn-creative-${k}.png`, url: `https://${host}/v/t45.1600-4/${hash}_n.png?_nc_sid=syn&oh=00_syn&oe=6A00`, width: 1080, height: 1080, created_time: "2026-01-04T12:00:00+0530", status: "ACTIVE" }, bytes: syntheticPng(`${act}:${k}`), host });
          const link = `https://synthetic-saree.test/products/${product.handle}?utm_source=facebook&utm_medium=paid&utm_campaign=${cid}`;
          const creative: Obj = { id: crid, account_id: n, name: `SYN creative ${k}`, status: "ACTIVE", title: `Festive ${product.handle.replace(/-/g, " ")}`, body: "Handwoven, ships across India. SYNTHETIC copy.", call_to_action_type: kind === "messaging" ? "WHATSAPP_MESSAGE" : "SHOP_NOW", image_hash: hash, url_tags: "utm_source=facebook&utm_medium=paid&utm_content={{ad.id}}" };
          if (kind === "dpa") Object.assign(creative, { product_set_id: this.catalog.product_set_id, template_url_spec: { web: { url: "https://synthetic-saree.test/products/{{product.retailer_id}}" } }, object_story_spec: { page_id: this.pages[0].id, template_data: { link: "https://synthetic-saree.test", message: "{{product.name}}" } } });
          else if (k % 4 === 1) Object.assign(creative, { object_story_spec: { page_id: this.pages[0].id, link_data: { link, child_attachments: this.catalog.products.slice(0, 3).map((p) => ({ link: `https://synthetic-saree.test/products/${p.handle}`, name: p.handle, image_hash: hash })) } } });
          else Object.assign(creative, { link_url: link, object_story_spec: { page_id: this.pages[0].id, instagram_user_id: `7${n}`, link_data: { link, message: creative.body, call_to_action: { type: creative.call_to_action_type } } } });
          if (k % 5 === 0) { creative.video_id = id(500 + k); this.videos.push({ id: creative.video_id, title: `SYN video ${k}`, length: 14.5, created_time: "2026-01-04T12:00:00+0530", picture: "https://scontent.xx.fbcdn.net/v/t15.5256-10/thumb_n.jpg" }); }
          this.creatives.push(creative);
          this.ads.push({ id: aid, account_id: n, campaign_id: cid, adset_id: sid, name: `SYN ad ${k}`, status: k === 6 ? "DELETED" : "ACTIVE", effective_status: k === 6 ? "DELETED" : ci === 3 ? "CAMPAIGN_PAUSED" : "ACTIVE", creative: { id: crid },
            tracking_specs: [{ "action.type": ["offsite_conversion"], fb_pixel: [this.pixels[0].id] }], created_time: "2026-01-04T12:00:00+0530", updated_time: "2026-06-01T09:00:00+0530", _kind: kind, _product: product.id });
        }
      }
    });
    // Change history and billing charges for the last 40 days.
    const now = Date.now();
    this.activities.push({ event_time: new Date(now - 35 * DAY).toISOString(), event_type: "update_ad_set_budget", translated_event_type: "Ad set budget updated", object_id: this.adsets[0].id, object_name: this.adsets[0].name, object_type: "ADSET", extra_data: JSON.stringify({ old_value: { value: 40000, currency: opts.currency }, new_value: { value: 50000, currency: opts.currency } }), actor_id: "100000000000001", actor_name: "Synthetic Marketer", application_id: "", application_name: "", date_time_in_timezone: "" });
    this.activities.push({ event_time: new Date(now - 20 * DAY).toISOString(), event_type: "update_ad_run_status", translated_event_type: "Ad status updated", object_id: this.ads[6].id, object_name: this.ads[6].name, object_type: "AD", extra_data: JSON.stringify({ old_value: "ACTIVE", new_value: "DELETED" }), actor_id: "100000000000001", actor_name: "Synthetic Marketer", application_id: "", application_name: "", date_time_in_timezone: "" });
  }
  get numeric() { return this.act.slice(4); }
  get account(): Obj {
    return { id: this.act, account_id: this.numeric, name: this.opts.name, account_status: this.opts.status ?? 1, disable_reason: 0, currency: this.opts.currency, timezone_name: this.opts.tz, timezone_offset_hours_utc: this.opts.tz === "Asia/Kolkata" ? 5.5 : 0, business: this.business, owner: this.business.id,
      amount_spent: "0", spend_cap: "0", balance: "0", is_prepay_account: false, funding_source_details: { id: "SYN-FS", display_string: "SYNTHETIC card ending 0000", type: 1 }, created_time: "2025-01-15T10:00:00+0530", attribution_spec: [{ event_type: "CLICK_THROUGH", window_days: 7 }, { event_type: "VIEW_THROUGH", window_days: 1 }] };
  }
}

export interface MetaFaults { rateLimitNext?: number; serverErrorNext?: number; tooMuchDataNext?: number; leakForeignRow?: boolean }

export class MetaGraphSim {
  accounts = new Map<string, MetaAccountSim>();
  tokens = new Map<string, { perms: string[]; accounts: Set<string>; expired?: boolean; revoked?: boolean }>();
  faults: MetaFaults = {};
  /** Delayed conversions added to days still inside the 28-day revision window (simulates Meta revising metrics). */
  revision = 0;
  requests: Array<{ method: string; path: string; query: Record<string, string> }> = [];
  mutationsAttempted = 0;
  /** Synthetic fixture opt-in for account-limited breakdowns; never interpreted as a provider guarantee. */
  breakdownsAvailable = true;
  addAccount(a: MetaAccountSim) { this.accounts.set(a.act, a); return a; }
  token(t: string, perms: string[], accounts: string[]) { this.tokens.set(t, { perms, accounts: new Set(accounts) }); }

  /** Additive per-ad-per-day delivery. Deterministic. Undelivered days produce no row (as Meta does). */
  adDay(a: MetaAccountSim, ad: Obj, date: string) {
    if (ad._kind === "traffic" && date > dayStr(10)) return null; // campaign paused: no delivery, no row
    const r = h(`${ad.id}:${date}`), impressions = 1500 + Math.floor(r * 5000);
    const clicks = Math.floor(impressions * (0.012 + r * 0.01)), link = Math.floor(clicks * 0.72), outbound = Math.floor(link * 0.95), lpv = Math.floor(link * 0.8);
    const spendMinor = Math.round(impressions * (95 + r * 60) / 10); // paise
    const withinRevision = Date.now() - Date.parse(`${date}T00:00:00Z`) < 28 * DAY;
    const c1 = Math.floor(lpv * 0.025), c7 = c1 + Math.floor(lpv * 0.012) + (withinRevision ? this.revision : 0), c28 = c7 + Math.floor(lpv * 0.006), v1 = Math.floor(impressions * 0.0004);
    const shopping = ad._kind === "sales" || ad._kind === "dpa";
    const aov = 1800 + Math.floor(r * 2400);
    const W: Record<string, number> = { "1d_click": c1, "7d_click": c7, "28d_click": c28, "1d_view": v1 };
    return {
      impressions, reach: Math.floor(impressions / (1.25 + r * 0.3)), clicks, link, outbound, lpv, spendMinor,
      actions: {
        link_click: { "1d_click": link, "7d_click": link, "28d_click": link, "1d_view": 0 }, landing_page_view: { "1d_click": lpv, "7d_click": lpv, "28d_click": lpv, "1d_view": 0 },
        post_engagement: { "1d_click": clicks + Math.floor(impressions * 0.01), "7d_click": clicks + Math.floor(impressions * 0.01), "28d_click": clicks + Math.floor(impressions * 0.01), "1d_view": 0 },
        ...(ad.creative && a.creatives.find((c) => c.id === ad.creative.id)?.video_id ? { video_view: { "1d_click": Math.floor(impressions * 0.3), "7d_click": Math.floor(impressions * 0.3), "28d_click": Math.floor(impressions * 0.3), "1d_view": 0 } } : {}),
        ...(shopping ? {
          "offsite_conversion.fb_pixel_view_content": scale(W, 6), "offsite_conversion.fb_pixel_add_to_cart": scale(W, 2.5), "offsite_conversion.fb_pixel_initiate_checkout": scale(W, 1.6),
          "offsite_conversion.fb_pixel_purchase": W, omni_purchase: W,
        } : {}),
        ...(ad._kind === "messaging" ? { "onsite_conversion.messaging_conversation_started_7d": scale(W, 3), "onsite_conversion.messaging_first_reply": scale(W, 2) } : {}),
      } as Record<string, Record<string, number>>,
      purchaseValue: shopping ? Object.fromEntries(Object.entries(W).map(([k, v]) => [k, v * aov])) : null,
    };
  }

  insights(a: MetaAccountSim, q: Record<string, string>) {
    const level = q.level ?? "ad", fields = (q.fields ?? "").split(","), breakdowns = q.breakdowns ? q.breakdowns.split(",") : [];
    const { since, until } = JSON.parse(q.time_range);
    const windows: string[] = JSON.parse(q.action_attribution_windows ?? '["7d_click","1d_view"]');
    const daily = q.time_increment === "1";
    if (!this.breakdownsAvailable && breakdowns.includes("impression_device")) return paginate([], q, `/${a.act}/insights`);
    const okCombos = ["", "impression_device", "age", "gender", "age,gender", "country", "region", "publisher_platform", "publisher_platform,platform_position", "publisher_platform,platform_position,impression_device", "device_platform", "hourly_stats_aggregated_by_advertiser_time_zone", "product_id"];
    if (!okCombos.includes(breakdowns.join(","))) return err(100, "(#100) Current combination of data breakdown columns is invalid");
    if (this.faults.tooMuchDataNext && this.faults.tooMuchDataNext-- > 0) return err(100, "Please reduce the amount of data you're asking for", 1487534);
    const dates: string[] = [];
    for (let t = Date.parse(`${since}T00:00:00Z`); t <= Date.parse(`${until}T00:00:00Z`); t += DAY) dates.push(new Date(t).toISOString().slice(0, 10));
    const hourly = breakdowns[0] === "hourly_stats_aggregated_by_advertiser_time_zone";
    const typeOne = breakdowns.includes("region") || hourly;
    const cells = cellsFor(breakdowns);
    // Bucket key: level object + day (or whole window) + breakdown cell.
    const buckets = new Map<string, { obj: Obj; start: string; stop: string; cell: Obj; ads: Array<{ ad: Obj; d: NonNullable<ReturnType<MetaGraphSim["adDay"]>>; w: number }> }>();
    for (const ad of a.ads) for (const date of dates) {
      const d = this.adDay(a, ad, date);
      if (!d) continue;
      const obj = level === "account" ? { account_id: a.numeric } : level === "campaign" ? a.campaigns.find((c) => c.id === ad.campaign_id)! : level === "adset" ? a.adsets.find((s) => s.id === ad.adset_id)! : ad;
      for (const cell of breakdowns[0] === "product_id" ? productCells(ad) : cells) {
        const key = `${obj.id ?? "acct"}|${daily ? date : "all"}|${JSON.stringify(cell.v)}`;
        if (!buckets.has(key)) buckets.set(key, { obj, start: daily ? date : since, stop: daily ? date : until, cell: cell.v, ads: [] });
        buckets.get(key)!.ads.push({ ad, d, w: cell.w });
      }
    }
    const rows: Obj[] = [];
    for (const b of buckets.values()) {
      const sum = (f: (d: any) => number) => b.ads.reduce((s, x) => s + Math.floor(f(x.d) * x.w), 0);
      const impressions = sum((d) => d.impressions);
      if (breakdowns.length && impressions < SUPPRESS_BELOW_IMPRESSIONS) continue; // SIMULATED small-cell omission
      const reachParts = b.ads.map((x) => Math.floor(x.d.reach * x.w)).sort((p, q) => q - p);
      const reach = Math.min(reachParts.reduce((s, v) => s + v, 0), reachParts[0] + Math.floor(reachParts.slice(1).reduce((s, v) => s + v, 0) * 0.3)); // de-duplicated, non-additive
      const spend = sum((d) => d.spendMinor) / 100, clicks = sum((d) => d.clicks), link = sum((d) => d.link);
      const actionTypes = new Set(b.ads.flatMap((x) => Object.keys(x.d.actions)));
      const isOffsiteOnly = b.cell.__offsiteOnly;
      const actions: Obj[] = [], values: Obj[] = [], cpa: Obj[] = [];
      for (const t of actionTypes) {
        if (typeOne && OFFSITE.test(t)) continue;               // Type-1 breakdowns drop off-Meta actions
        if (isOffsiteOnly !== undefined && isOffsiteOnly !== OFFSITE.test(t)) continue; // product_id: offsite actions live in the ∅ cell
        const entry: Obj = { action_type: t };
        const per = (w: string) => b.ads.reduce((s, x) => s + Math.floor((x.d.actions[t]?.[w] ?? 0) * x.w), 0);
        entry.value = String(per("7d_click") + per("1d_view"));
        for (const w of windows) if (!REMOVED_WINDOWS.has(w) && w !== "default") entry[w] = String(per(w));
        if (Number(entry.value) === 0 && windows.every((w) => !Number(entry[w] ?? 0))) continue; // Meta omits zero-valued action types
        actions.push(entry);
        if (Number(entry.value)) cpa.push({ action_type: t, value: (spend / Number(entry.value)).toFixed(6) });
        if (t === "omni_purchase" || t === "offsite_conversion.fb_pixel_purchase") {
          const v: Obj = { action_type: t, value: String(b.ads.reduce((s, x) => s + Math.floor(((x.d.purchaseValue?.["7d_click"] ?? 0) + (x.d.purchaseValue?.["1d_view"] ?? 0)) * x.w), 0)) };
          for (const w of windows) if (!REMOVED_WINDOWS.has(w)) v[w] = String(b.ads.reduce((s, x) => s + Math.floor((x.d.purchaseValue?.[w] ?? 0) * x.w), 0));
          values.push(v);
        }
      }
      const row: Obj = {};
      const put = (k: string, v: unknown) => { if (fields.includes(k) && v !== undefined) row[k] = v; };
      put("account_id", a.numeric);
      if (level !== "account") { put("campaign_id", b.obj.campaign_id ?? b.obj.id); put("campaign_name", a.campaigns.find((c) => c.id === (b.obj.campaign_id ?? b.obj.id))?.name); put("objective", a.campaigns.find((c) => c.id === (b.obj.campaign_id ?? b.obj.id))?.objective); }
      if (level === "adset" || level === "ad") { put("adset_id", level === "adset" ? b.obj.id : b.obj.adset_id); put("adset_name", a.adsets.find((s) => s.id === (level === "adset" ? b.obj.id : b.obj.adset_id))?.name); }
      if (level === "ad") { put("ad_id", b.obj.id); put("ad_name", b.obj.name); }
      put("spend", spend.toFixed(2)); put("impressions", String(impressions)); put("account_currency", a.opts.currency);
      if (!hourly) { put("reach", String(reach)); put("frequency", (impressions / Math.max(reach, 1)).toFixed(6)); }
      put("clicks", String(clicks)); put("inline_link_clicks", String(link)); put("outbound_clicks", [{ action_type: "outbound_click", value: String(sum((d) => d.outbound)) }]);
      put("cpc", clicks ? (spend / clicks).toFixed(6) : undefined); put("cpm", (spend / impressions * 1000).toFixed(6)); put("ctr", (clicks / impressions * 100).toFixed(6));
      if (actions.length) put("actions", actions);
      if (values.length) { put("action_values", values); const pv = Number(values.find((v) => v.action_type === "omni_purchase")?.value ?? 0); if (pv) put("purchase_roas", [{ action_type: "omni_purchase", value: (pv / spend).toFixed(6) }]); }
      if (cpa.length) put("cost_per_action_type", cpa);
      // Meta's value follows the ad-set attribution setting, independently of requested per-window keys.
      put("attribution_setting", "7d_click_1d_view");
      if (!hourly && !breakdowns.includes("region")) { const vv = actions.find((x) => x.action_type === "video_view"); if (vv) for (const p of ["video_play_actions", "video_p25_watched_actions", "video_p50_watched_actions", "video_p75_watched_actions", "video_p100_watched_actions", "video_thruplay_watched_actions"]) put(p, [{ action_type: "video_view", value: String(Math.floor(Number(vv.value) * ({ video_play_actions: 1, video_p25_watched_actions: 0.6, video_p50_watched_actions: 0.4, video_p75_watched_actions: 0.25, video_p100_watched_actions: 0.12, video_thruplay_watched_actions: 0.2 } as Obj)[p])) }]); }
      for (const [k, v] of Object.entries(b.cell)) if (!k.startsWith("__") && v !== undefined) row[k] = v;
      row.date_start = b.start; row.date_stop = b.stop;
      rows.push(row);
    }
    if (this.faults.leakForeignRow && rows[0]) rows[0] = { ...rows[0], account_id: "999999" };
    return paginate(rows, q, `/${a.act}/insights`);
  }
}

function scale(W: Record<string, number>, f: number) { return Object.fromEntries(Object.entries(W).map(([k, v]) => [k, Math.floor(v * f)])); }
function productCells(ad: Obj) {
  if (ad._kind !== "dpa") return [{ v: {}, w: 1 }].slice(0, 0);
  return [{ v: { product_id: ad._product, __offsiteOnly: false }, w: 1 }, { v: { __offsiteOnly: true }, w: 1 }];
}
function cellsFor(b: string[]): Array<{ v: Obj; w: number }> {
  const j = b.join(",");
  if (!j) return [{ v: {}, w: 1 }];
  if (j === "age") return AGES.map(([age, w]) => ({ v: { age }, w }));
  if (j === "gender") return GENDERS.map(([gender, w]) => ({ v: { gender }, w }));
  if (j === "age,gender") return AGES.flatMap(([age, wa]) => GENDERS.map(([gender, wg]) => ({ v: { age, gender }, w: wa * wg })));
  if (j === "country") return COUNTRIES.map(([country, w]) => ({ v: { country }, w }));
  if (j === "region") return REGIONS.map(([region, w]) => ({ v: { region }, w }));
  if (j === "device_platform") return DEVICES.map(([device_platform, w]) => ({ v: { device_platform }, w }));
  if (j.startsWith("publisher_platform")) {
    const agg = new Map<string, number>();
    for (const [k, w] of PLACEMENTS) { const parts = k.split("|").slice(0, b.length).join("|"); agg.set(parts, (agg.get(parts) ?? 0) + w); }
    return [...agg].map(([k, w]) => ({ v: Object.fromEntries(k.split("|").map((x, i) => [b[i], x])), w }));
  }
  if (j === "hourly_stats_aggregated_by_advertiser_time_zone") return Array.from({ length: 24 }, (_, hr) => ({ v: { hourly_stats_aggregated_by_advertiser_time_zone: `${String(hr).padStart(2, "0")}:00:00 - ${String(hr).padStart(2, "0")}:59:59` }, w: [0.5, 0.3, 0.2, 0.2, 0.2, 0.3, 0.6, 1, 1.4, 1.6, 1.7, 1.8, 1.9, 1.8, 1.7, 1.7, 1.8, 2, 2.4, 2.8, 3, 2.6, 1.8, 1].map((x) => x / 34.3)[hr] }));
  return [{ v: {}, w: 1 }];
}
function paginate(rows: Obj[], q: Record<string, string>, path: string) {
  const limit = Math.min(Number(q.limit ?? 25), 500), off = q.after ? Number(Buffer.from(q.after, "base64url").toString().slice(2)) : 0;
  const page = rows.slice(off, off + limit), next = off + limit < rows.length;
  const after = Buffer.from(`o:${off + page.length}`).toString("base64url");
  return json(200, { data: page, paging: { cursors: { before: Buffer.from(`o:${off}`).toString("base64url"), after }, ...(next ? { next: `https://graph.facebook.com/v27.0${path}?after=${after}` } : {}) } });
}
const pick = (o: Obj, fields: string) => Object.fromEntries(fields.split(",").filter((f) => o[f] !== undefined).map((f) => [f, o[f]]));

export function metaTransport(sim: MetaGraphSim): Transport {
  return async (req) => {
    const u = new URL(req.url);
    const query = Object.fromEntries(u.searchParams);
    sim.requests.push({ method: req.method, path: u.pathname, query });
    if (req.method !== "GET") { sim.mutationsAttempted++; return err(200, "SYNTHETIC: simulator never accepts writes"); }
    if (u.hostname === "scontent.xx.fbcdn.net" || u.hostname === "scontent-sin6-1.xx.fbcdn.net") {
      const img = [...sim.accounts.values()].flatMap((a) => [...a.images.values()]).find((i) => new URL(i.meta.url).pathname === u.pathname && i.host === u.hostname);
      return img ? { status: 200, headers: { "content-type": "image/png" }, bytes: img.bytes } : { status: 404, headers: {}, bytes: new Uint8Array() };
    }
    const tok = (req.headers?.authorization ?? "").replace(/^Bearer /, "");
    const t = sim.tokens.get(tok);
    if (!t) return err(190, "Invalid OAuth access token.", undefined, 400);
    if (t.expired) return err(190, "Error validating access token: Session has expired.", 463, 400);
    if (t.revoked) return err(190, "Error validating access token: The user has not authorized application.", 458, 400);
    if (sim.faults.rateLimitNext && sim.faults.rateLimitNext-- > 0) return err(80004, "There have been too many calls to this ad-account.", 2446079, 400, { "x-business-use-case-usage": JSON.stringify({ [u.pathname.split("/")[2] ?? "x"]: [{ type: "ads_insights", call_count: 100, total_cputime: 30, total_time: 40, estimated_time_to_regain_access: 0 }] }) });
    if (sim.faults.serverErrorNext && sim.faults.serverErrorNext-- > 0) return err(2, "An unexpected error has occurred. Please retry your request later.", undefined, 500);
    const [, , node, edge, ...rest] = u.pathname.split("/");
    if (rest.length) return err(100, "Unknown path components");
    if (node === "me" && edge === "permissions") return json(200, { data: t.perms.map((permission) => ({ permission, status: "granted" })) });
    const a = sim.accounts.get(node);
    if (!a || !t.accounts.has(node)) return err(200, "(#200) Requires ads_read permission or the user is not authorized for this ad account", 1487472, 403);
    if (!t.perms.includes("ads_read")) return err(200, "(#200) Requires ads_read permission", undefined, 403);
    if (!edge) return json(200, pick(a.account, query.fields ?? "id"));
    const f = query.fields ?? "id";
    const list = (rows: Obj[]) => paginate(rows.map((r) => pick(r, f)), query, `/${node}/${edge}`);
    switch (edge) {
      case "insights": return sim.insights(a, query);
      case "promote_pages": return list(a.pages);
      case "adspixels": return list(a.pixels);
      case "campaigns": return list(a.campaigns);
      case "adsets": return list(a.adsets);
      case "ads": return list(a.ads);
      case "adcreatives": return list(a.creatives);
      case "advideos": return list(a.videos);
      case "adimages": {
        const hashes: string[] | null = query.hashes ? JSON.parse(query.hashes) : null;
        return list([...a.images.values()].map((i) => i.meta).filter((m) => !hashes || hashes.includes(m.hash)));
      }
      case "activities": {
        const since = query.since ? Date.parse(query.since) : Date.now() - 7 * DAY, until = query.until ? Date.parse(query.until) + DAY : Date.now() + DAY;
        return list(billing(sim, a).concat(a.activities).filter((x) => Date.parse(x.event_time) >= since && Date.parse(x.event_time) < until).sort((x, y) => y.event_time.localeCompare(x.event_time)));
      }
      default: return err(100, `(#100) Tried accessing nonexisting field (${edge})`);
    }
  };
}

/** SIMULATED threshold billing: one charge per 10 days of account spend (in account currency), as activity events. */
export function billing(sim: MetaGraphSim, a: MetaAccountSim): Obj[] {
  const out: Obj[] = [];
  for (let block = 0; block < 4; block++) {
    let minor = 0;
    for (let d = block * 10 + 1; d <= block * 10 + 10; d++) for (const ad of a.ads) minor += sim.adDay(a, ad, dayStr(d))?.spendMinor ?? 0;
    out.push({ event_time: new Date(Date.parse(`${dayStr(block * 10)}T06:00:00Z`)).toISOString(), event_type: "ad_account_billing_charge", translated_event_type: "Account billed", object_id: a.numeric, object_name: a.opts.name, object_type: "ACCOUNT",
      extra_data: JSON.stringify({ currency: a.opts.currency, new_value: minor, transaction_id: `SYN-TX-${a.numeric}-${block}`, action: 67, type: "payment_amount", covers: { since: dayStr(block * 10 + 10), until: dayStr(block * 10 + 1) } }), actor_id: "", actor_name: "", application_id: "", application_name: "", date_time_in_timezone: "" });
  }
  return out;
}
