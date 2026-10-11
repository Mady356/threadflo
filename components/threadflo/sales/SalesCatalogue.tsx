"use client";
import { useMemo } from "react";
import {useCatalogueProfiles} from "@/lib/smart-capture/use-catalogue-profiles";
import { selectedSummary } from "@/lib/smart-capture/catalogue";
import { Heart, Ban, ScanLine, SlidersHorizontal } from "lucide-react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { CatalogueItem, useSalesCatalogue } from "./useSalesCatalogue";
import { Photo, Button, Empty, SearchInput, money } from "../ui";
export function SalesCatalogue({
  catalogue,
  ready,
  entity,
  locationName,
  visit,
  update,
  add,
  details,
  scan,
  filters,
  request,
}: {
  catalogue: ReturnType<typeof useSalesCatalogue>;
  /** False while the visit loads; adding then would be overwritten. */
  ready: boolean;
  entity: string;
  locationName: string;
  visit: SalesVisit;
  update: (fn: (v: SalesVisit) => void) => void;
  add: (item: CatalogueItem) => void;
  details: (item: CatalogueItem) => void;
  scan: () => void;
  filters: () => void;
  request: () => void;
}) {
  const f = visit.filters;
  // Reviewed photos and summaries for the products on screen only.
  const profiles = useCatalogueProfiles(entity, catalogue.items.map((item) => item.product.id));
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.productId, p])), [profiles]);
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
          {locationName || "Choose location"}
        </span>
        <span>{catalogue.total} items</span>
      </div>
      {catalogue.error && !catalogue.items.length ? (
        <Empty title="Could not load items">
          <p>{catalogue.error}</p>
          <Button onClick={catalogue.retry}>Retry</Button>
        </Empty>
      ) : catalogue.loading ? (
        <Empty title="Loading catalogue…" />
      ) : !catalogue.items.length ? (
        <Empty
          title={
            catalogue.catalogueSize ? "No matching items" : "No stock available here"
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
          {catalogue.items.map((item) => {
            const p = item.product, line = item.line, stock = item.stock;
            return (
              <article key={p.id} className="sv-product">
                <button
                  className="sv-product-image"
                  onClick={() => details(item)}
                  aria-label={`View ${p.title}`}
                >
                  <Photo src={profileById.get(p.id)?.photoUrl || line.photo} />
                </button>
                <div className="sv-product-body">
                  <button className="sv-name-button" onClick={() => details(item)}>
                    {p.title}
                  </button>
                  <small>
                    {p.business_product_code || p.barcode || "Code not set"}
                  </small>
                  <strong>
                    {selectedSummary(profileById.get(p.id))?<small style={{display:'block'}}>{selectedSummary(profileById.get(p.id))}</small>:null}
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
                      disabled={!stock.here || !ready}
                      onClick={() => add(item)}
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
          {catalogue.hasMore ? <Button disabled={catalogue.loadingMore} onClick={() => void catalogue.loadMore()}>{catalogue.loadingMore ? "Loading…" : "Show more items"}</Button> : null}
        </div>
      )}
    </section>
  );
}
