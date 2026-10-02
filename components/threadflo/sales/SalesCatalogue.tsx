"use client";
import { useEffect, useMemo, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  selectedSearchText,
  selectedSummary,
  type CatalogueProfile,
} from "@/lib/smart-capture/catalogue";
import { Heart, Ban, ScanLine, SlidersHorizontal } from "lucide-react";
import type { Store } from "@/lib/threadflo/data";
import { productLine, productPhoto } from "@/lib/threadflo/data";
import type { Product } from "@/lib/os-types";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { Photo, Button, Empty, SearchInput, money } from "../ui";
export function retailLine(
  s: Store,
  p: Product,
  location: string,
): VoucherLine {
  const l = productLine(s, p, "si"),
    master = s.itemMasters.find((m) => m.id === p.item_master_id),
    stock = s.inventoryUnits.find(
      (u) =>
        u.product_id === p.id &&
        u.location_id === location &&
        u.status === "in_stock",
    );
  return {
    ...l,
    rate: master?.gst_inclusive_retail_rate ?? stock?.selling_price ?? l.rate,
    variant: [master?.colour, master?.size].filter(Boolean).join(" · "),
    priceOrigin: master?.gst_inclusive_retail_rate
      ? "Item Master retail price · GST included"
      : "Standard retail price · GST included",
  };
}
export function availability(s: Store, pid: string, location: string) {
  const stock = s.inventoryUnits.filter((u) => u.product_id === pid),
    here = stock
      .filter((u) => u.location_id === location && u.status === "in_stock")
      .reduce((n, u) => n + u.quantity, 0),
    elsewhere = stock
      .filter((u) => u.location_id !== location && u.status === "in_stock")
      .reduce((n, u) => n + u.quantity, 0),
    reserved = stock
      .filter((u) => u.status === "reserved")
      .reduce((n, u) => n + u.quantity, 0);
  return {
    here,
    elsewhere,
    reserved,
    label: here
      ? `${here} available here`
      : elsewhere
        ? `${elsewhere} available elsewhere`
        : reserved
          ? "Reserved"
          : "Unavailable",
  };
}
export function SalesCatalogue({
  s,
  visit,
  update,
  add,
  details,
  scan,
  filters,
  request,
}: {
  s: Store;
  visit: SalesVisit;
  update: (fn: (v: SalesVisit) => void) => void;
  add: (p: Product) => void;
  details: (p: Product) => void;
  scan: () => void;
  filters: () => void;
  request: () => void;
}) {
  const f = visit.filters,
    location = String(visit.document.h.godown);
  const [profiles, setProfiles] = useState<CatalogueProfile[]>([]);
  const [profileRevision,setProfileRevision]=useState(0);
  useEffect(()=>{const changed=()=>setProfileRevision(n=>n+1);window.addEventListener('passport-reviewed',changed);return()=>window.removeEventListener('passport-reviewed',changed);},[]);
  useEffect(() => {
    let active = true;
    setProfiles([]);
    const load = async () => {
      let offset: number | null = 0;
      const rows: CatalogueProfile[] = [];
      while (active && offset !== null) {
        const r = await captureJSON(
          `/api/capture/profiles?entity=${encodeURIComponent(s.activeEntityId)}&offset=${offset}`,
        );
        rows.push(...(r.rows as CatalogueProfile[]));
        offset = r.next as number | null;
      }
      if (active) setProfiles(rows);
    };
    void load().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [s.activeEntityId,profileRevision]);
  const reviewed = useMemo(
    () => new Map(profiles.map((p) => [p.productId, selectedSearchText(p)])),
    [profiles],
  );
  const products = s.products.filter((p) => {
    const item = s.itemMasters.find((m) => m.id === p.item_master_id),
      text = [
        p.title,
        p.business_product_code,
        p.barcode,
        p.category,
        profiles.some(profile=>profile.productId===p.id)?'':p.color_note,
        item?.fabric,
        item?.occasion,
        reviewed.get(p.id),
      ]
        .join(" ")
        .toLowerCase();
    return (
      (!f.query || text.includes(f.query.toLowerCase())) &&
      (!f.category || p.category === f.category) &&
      (!f.occasion || text.includes(f.occasion.toLowerCase())) &&
      (!f.liked || visit.reactions[p.id] === "like") &&
      (!f.maxPrice ||
        Number(retailLine(s, p, location).rate) <= Number(f.maxPrice))
    );
  });
  return (
    <section className="sv-catalogue" aria-label="Show items">
      <div className="sv-search-row">
        <SearchInput
          value={f.query}
          onChange={(query) =>
            update((v) => {
              v.filters.query = query;
            })
          }
          placeholder="Search catalogue"
        />
        <Button aria-label="Scan item" onClick={scan}>
          <ScanLine />
        </Button>
      </div>
      <div className="sv-filters">
        <Button onClick={filters}>
          <SlidersHorizontal />
          Filters
        </Button>
        <button
          aria-pressed={f.liked}
          onClick={() =>
            update((v) => {
              v.filters.liked = !v.filters.liked;
            })
          }
        >
          Liked items
        </button>
        {f.category && (
          <button
            onClick={() =>
              update((v) => {
                v.filters.category = "";
              })
            }
          >
            {f.category} ×
          </button>
        )}
        {f.occasion && (
          <button
            onClick={() =>
              update((v) => {
                v.filters.occasion = "";
              })
            }
          >
            {f.occasion} ×
          </button>
        )}
      </div>
      <div className="sv-catalog-caption">
        <span>
          {s.locations.find((l) => l.id === location)?.name ||
            "Choose location"}
        </span>
        <span>{products.length} items</span>
      </div>
      {s.operationalLoadError ? (
        <Empty title="Could not load items">
          <p>{s.operationalLoadError}</p>
          <Button onClick={s.retryOperationalLoad}>Retry</Button>
        </Empty>
      ) : !s.operationalHydrated ? (
        <Empty title="Loading catalogue…" />
      ) : !products.length ? (
        <Empty
          title={
            s.products.length ? "No matching items" : "No stock available here"
          }
        >
          <Button onClick={request}>Save customer request</Button>
          <Button
            onClick={() =>
              update((v) => {
                v.filters = {
                  query: "",
                  category: "",
                  occasion: "",
                  liked: false,
                  maxPrice: "",
                };
              })
            }
          >
            Clear filters
          </Button>
        </Empty>
      ) : (
        <div className="sv-products">
          {products.map((p) => {
            const line = retailLine(s, p, location),
              stock = availability(s, p.id, location);
            return (
              <article key={p.id} className="sv-product">
                <button
                  className="sv-product-image"
                  onClick={() => details(p)}
                  aria-label={`View ${p.title}`}
                >
                  <Photo src={productPhoto(s, p.id)} />
                </button>
                <div className="sv-product-body">
                  <button className="sv-name-button" onClick={() => details(p)}>
                    {p.title}
                  </button>
                  <small>
                    {p.business_product_code || p.barcode || "Code not set"}
                  </small>
                  <strong>
                    {selectedSummary(profiles.find(profile=>profile.productId===p.id))?<small style={{display:'block'}}>{selectedSummary(profiles.find(profile=>profile.productId===p.id))}</small>:null}
                    {money(Number(line.rate))} <small>incl. GST</small>
                  </strong>
                  <small>{stock.label}</small>
                  <div className="sv-product-actions">
                    <button
                      aria-label={`Like ${p.title}`}
                      aria-pressed={visit.reactions[p.id] === "like"}
                      onClick={() =>
                        update((v) => {
                          if (v.reactions[p.id] === "like")
                            delete v.reactions[p.id];
                          else v.reactions[p.id] = "like";
                        })
                      }
                    >
                      <Heart />
                    </button>
                    <button
                      aria-label={`Pass ${p.title}`}
                      aria-pressed={visit.reactions[p.id] === "pass"}
                      onClick={() =>
                        update((v) => {
                          if (v.reactions[p.id] === "pass")
                            delete v.reactions[p.id];
                          else v.reactions[p.id] = "pass";
                        })
                      }
                    >
                      <Ban />
                    </button>
                    <Button
                      variant="primary"
                      disabled={!stock.here}
                      onClick={() => add(p)}
                    >
                      {visit.document.lines.some((l) => l.pid === p.id)
                        ? "In bill"
                        : "Add"}
                    </Button>
                  </div>
                  {visit.reactions[p.id] === "pass" ? (
                    <label>
                      Reason (optional)
                      <input
                        aria-label={`Pass reason for ${p.title}`}
                        value={visit.reactionReasons?.[p.id] || ""}
                        onChange={(e) =>
                          update((v) => {
                            v.reactionReasons = {
                              ...v.reactionReasons,
                              [p.id]: e.target.value,
                            };
                          })
                        }
                      />
                    </label>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
