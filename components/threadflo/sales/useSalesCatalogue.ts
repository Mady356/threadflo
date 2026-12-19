"use client";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { readCache, writeCache } from "@/lib/client-cache";
import { OSStoreContext } from "@/lib/os-store-provider";
import { isServerBackedClient } from "@/lib/operational/hydrate";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import type { Store } from "@/lib/threadflo/data";
import { useWorkspaceBootstrap, type Bootstrap } from "@/lib/workspace-bootstrap";
import type { CatalogueItem } from "@/lib/server/sales-catalogue";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import type {FacetOptions} from '@/lib/threadflo/catalogue-filters';

export type { CatalogueItem };
export function channelItem(item: CatalogueItem, channel: unknown): CatalogueItem {
  const wholesale = channel === "Wholesale";
  return { ...item, line: { ...item.line,
    pricingChannel: wholesale ? "Wholesale" : "Retail",
    rate: item.line.priceKnown!==undefined?item.line.rate:wholesale ? item.line.wholesaleRate ?? item.line.retailRate ?? item.line.rate : item.line.retailRate ?? item.line.rate,
    priceOrigin: wholesale ? item.line.wholesaleRate == null ? "Retail fallback · manager approval required" : "Wholesale price · GST included" : item.line.priceOrigin,
  } };
}
type Page = { items: CatalogueItem[]; total: number; catalogueSize: number; next: number | null; categories?: string[];facets?:FacetOptions };

/** A new bill line for this item; each call gets its own line identity. */
export function catalogueSelection(item: CatalogueItem) {
  const choices = [...new Map((item.variants || []).map(v => [JSON.stringify([v.colour,v.size]),v])).values()];
  const chosen = choices.length === 1 ? choices[0] : null;
  return {pid:item.product.id,unit:item.line.unit,variant:item.line.variant,
    requestedColour:chosen?.colour || undefined,requestedSize:chosen?.size || undefined};
}
export function catalogueLine(item: CatalogueItem): VoucherLine {
  const { line } = item;
  const prices=(item.variants||[]).map(v=>v.price),preset=prices.length&&prices.every(p=>p!==null&&p===prices[0])?prices[0]:undefined;
  return {
    id: crypto.randomUUID(),
    name: line.name,
    code: line.code,
    photo: line.photo,
    itemMasterId: line.itemMasterId,
    category: line.category,
    qty: 1,
    rate: line.rate,
    disc: 0,
    hsn: line.hsn,
    tax_profile: line.tax_profile,
    note: "",
    ...catalogueSelection(item),
    presetRate:preset??undefined,
    priceBinding:"catalogue",
    pricingChannel:line.pricingChannel || "Retail",
    priceKnown:line.priceKnown ?? true,
    priceOrigin: line.priceOrigin,
  } as VoucherLine;
}

async function getJSON<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(body.error || "Could not load the catalogue"), { status: response.status });
  return body as T;
}

/** Exact products by Item Master, code or ID for variant pickers and scans. */
export function lookupCatalogue(entity: string, location: string, query: { master?: string; family?: string; code?: string; ids?: string[]; taxDate?: string }) {
  const params = new URLSearchParams({ entity, location });
  if (query.master) params.set("master", query.master);
  if (query.family) params.set("family", query.family);
  if (query.code) params.set("code", query.code);
  if (query.ids) params.set("ids", query.ids.join(","));
  if (query.taxDate) params.set("taxDate", query.taxDate);
  return getJSON<{ items: CatalogueItem[] }>(`/api/sales/catalogue?${params}`).then((body) => body.items);
}

type LocalModule = typeof import("./localSalesCatalogue");

/**
 * Branch and locations for Record Sale. Server-backed sessions use the
 * workspace bootstrap; local test mode (no database) derives them from the
 * browser-local workspace, as the form did before.
 */
export function useSalesWorkspace() {
  const bootstrap = useWorkspaceBootstrap();
  const store = useContext(OSStoreContext) as Store | null;
  const [local] = useState(() => typeof window !== "undefined" && !isServerBackedClient());
  const localData = useMemo<Bootstrap | null>(() => !local || !store ? null : {
    user: { id: store.activeUser.id, role: String(store.activeUser.role || "") },
    business: { id: store.businessGroup.id, name: store.businessGroup.name },
    entities: store.companyEntities.map((e) => ({ id: e.id, name: e.name, gstin: e.gstin || undefined })),
    locations: store.locations.map((l) => ({ id: l.id, name: l.name, company_entity_id: l.company_entity_id, location_type: l.location_type })),
    activeEntityId: store.activeEntityId,
  }, [local, store]);
  if (!local) return bootstrap;
  return { ...bootstrap, data: localData, loading: !localData, error: "" };
}

/** Paged Record Sale catalogue for one selling location and the visit's filters. */
export function useSalesCatalogue(scope: string, entity: string, location: string, visit: SalesVisit) {
  const local = useLocalCatalogue(entity, location, visit);
  const remote = useRemoteCatalogue(local.active ? "" : scope, local.active ? "" : entity, location, visit);
  const result = local.active ? local.result : remote;
  const channel = visit.document.h.sale_type;
  const lookupSource = result.lookup;
  const lookup = useCallback(async (query: { master?: string; family?: string; code?: string; ids?: string[]; taxDate?: string }) => (await lookupSource(query)).map((item) => channelItem(item, channel)), [lookupSource, channel]);
  return { ...result, items: result.items.map((item) => channelItem(item, channel)), lookup };
}

/** Local test mode reads the browser-local workspace; it never fetches the store. */
function useLocalCatalogue(entity: string, location: string, visit: SalesVisit) {
  const [active] = useState(() => typeof window !== "undefined" && !isServerBackedClient());
  const store = useContext(OSStoreContext) as Store | null;
  const [module, setModule] = useState<LocalModule | null>(null);
  const [count, setCount] = useState(40);
  useEffect(() => {
    if (active) void import("./localSalesCatalogue").then(setModule);
  }, [active]);
  useEffect(() => setCount(40), [visit.filters, location]);
  const profiles = useCatalogueProfiles(entity, active && store ? store.products.map((p) => p.id) : []);
  const lookup = useCallback(
    async (query: { master?: string; family?: string; code?: string; ids?: string[]; taxDate?: string }) =>
      store && module ? module.localCatalogueLookup(store, location, query) : [],
    [store, module, location],
  );
  const page = useMemo(
    () => (active && store && module ? module.localCataloguePage(store, visit, location, profiles, count) : null),
    [active, store, module, visit, location, profiles, count],
  );
  const result = {
    items: page?.items || [],
    total: page?.total ?? 0,
    catalogueSize: page?.catalogueSize ?? 0,
    categories: page?.categories || [],
    facets:page?.facets,
    hasMore: Boolean(page?.next),
    loading: !page,
    loadingMore: false,
    error: "",
    loadMore: async () => setCount((n) => n + 40),
    retry: () => undefined,
    lookup,
  };
  return { active, result };
}

function useRemoteCatalogue(scope: string, entity: string, location: string, visit: SalesVisit) {
  const f = visit.filters;
  const liked = f.liked ? Object.keys(visit.reactions).filter((id) => visit.reactions[id] === "like").sort().join(",") : null;
  const params = new URLSearchParams({ entity, location, q: f.query.trim(), category: f.category, occasion: f.occasion });
  if (liked !== null) params.set("liked", liked);
  if (f.maxPrice) params.set("maxPrice", String(f.maxPrice));
  if(f.minPrice)params.set('minPrice',f.minPrice);
  for(const key of ['categories','colours','sizes','fabrics','locations','availability'] as const)for(const value of f[key]||[])params.append(key,value);
  params.set('sort',f.sort||'name');params.set('channel',String(visit.document.h.sale_type||'Retail'));
  const key = params.toString();
  const cacheKey = entity && location ? `sales-catalogue:${scope}:${key}` : "";
  // Facets describe the branch's whole catalogue, not the search, so a search
  // reuses the ones this location already returned and the server describes
  // only matching products (5.5 s at 10,000 products otherwise, #130).
  const held = useRef<{ place: string; facets: FacetOptions } | null>(null);
  const place = `${entity}|${location}`;
  const skipFacets = Boolean(f.query.trim()) && held.current?.place === place;
  const request = skipFacets ? `${key}&facets=0` : key;
  const [page, setPage] = useState<{ key: string; data: Page } | null>(null);
  const [loading, setLoading] = useState(false), [more, setMore] = useState(false), [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const typed = useRef("");

  useEffect(() => {
    if (!entity || !location) return;
    const controller = new AbortController();
    const cached = readCache<Page>(cacheKey);
    if (cached) setPage({ key, data: cached });
    if (cached?.facets) held.current = { place, facets: cached.facets };
    setLoading(!cached);
    setError("");
    // Debounce typing only; opening the form, filters and location changes load at once.
    const typing = typed.current !== f.query;
    typed.current = f.query;
    const timer = setTimeout(() => {
      void getJSON<Page>(`/api/sales/catalogue?${request}`, controller.signal)
        .then((data) => {
          if (data.facets) held.current = { place, facets: data.facets };
          const known = held.current;
          const page = data.facets || !known || known.place !== place ? data : { ...data, facets: known.facets };
          writeCache(cacheKey, page);
          setPage({ key, data: page });
        })
        .catch((e) => {
          if (controller.signal.aborted) return;
          if (e.status === 401 || e.status === 403) setPage(null);
          setError(e.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, typing ? 200 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `request` follows `key`; whether facets are held must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cacheKey, entity, location, f.query, attempt]);

  const current = page?.key === key ? page.data : null;
  const lookup = useCallback(
    (query: { master?: string; family?: string; code?: string; ids?: string[]; taxDate?: string }) => lookupCatalogue(entity, location, query),
    [entity, location],
  );
  const loadMore = useCallback(async () => {
    if (!current?.next || more) return;
    setMore(true);
    try {
      const data = await getJSON<Page>(`/api/sales/catalogue?${key}&cursor=${current.next}`);
      setPage((old) => old?.key === key
        ? { key, data: { ...old.data, items: [...old.data.items, ...data.items.filter((i) => !old.data.items.some((o) => o.product.id === i.product.id))], next: data.next, total: data.total } }
        : old);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load more items");
    } finally {
      setMore(false);
    }
  }, [current?.next, key, more]);

  return {
    items: current?.items || [],
    total: current?.total ?? 0,
    catalogueSize: current?.catalogueSize ?? 0,
    categories: current?.categories || [],
    facets:current?.facets,
    hasMore: Boolean(current?.next),
    loading: loading && !current,
    loadingMore: more,
    error,
    loadMore,
    retry: () => setAttempt((n) => n + 1),
    lookup,
  };
}
