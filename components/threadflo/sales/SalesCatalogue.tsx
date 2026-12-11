"use client";
import { retailVisitEvent, setReaction } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { useCallback, useState, useMemo, type ReactNode } from "react";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import { ApprovedIcon } from "../ApprovedIcon";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { CatalogueItem, useSalesCatalogue } from "./useSalesCatalogue";
import { Photo, Button, Empty, IconButton, money } from "../ui";
import { CatalogueFilters } from "./CatalogueFilters";
import { clearCatalogueFacets } from "@/lib/threadflo/catalogue-filters";
import { useSalesWorkspace } from "./useSalesCatalogue";
import "./catalogue.css";
export function SalesCatalogue({
  catalogue,
  ready,
  entity,
  visit,
  update,
  add,
  details,
  filters,
  request,
  saveForCustomer,
  customerControl,
  scan,
}: {
  catalogue: ReturnType<typeof useSalesCatalogue>;
  ready: boolean;
  entity: string;
  locationName: string;
  visit: SalesVisit;
  update: (fn: (v: SalesVisit) => void) => void;
  add: (item: CatalogueItem) => void;
  details: (item: CatalogueItem) => void;
  filters: () => void;
  request: () => void;
  saveForCustomer?: (id: string) => void;
  customerControl?: ReactNode;
  scan: () => void;
}) {
  const [panel, setPanel] = useState<"filter" | "sort" | null>(null),
    workspace = useSalesWorkspace();
  const closePanel = useCallback(() => setPanel(null), []);
  const filterCount =
    (
      [
        "categories",
        "colours",
        "sizes",
        "fabrics",
        "locations",
        "availability",
      ] as const
    ).reduce((n, key) => n + (visit.filters[key]?.length || 0), 0) +
    (visit.filters.maxPrice ? 1 : 0) +
    (visit.filters.category ? 1 : 0);
  const profiles = useCatalogueProfiles(
      entity,
      catalogue.items.map((item) => item.product.id),
    ),
    byId = useMemo(
      () => new Map(profiles.map((profile) => [profile.productId, profile])),
      [profiles],
    );
  function decrement(pid: string) {
    update((visit) => {
      const index = visit.document.lines.findLastIndex(
        (line) => line.pid === pid && !line.service && !line.reference,
      );
      if (index < 0) return;
      const line = visit.document.lines[index];
      if (number(line.qty) <= 1) visit.document.lines.splice(index, 1);
      else line.qty = number(line.qty) - 1;
    });
  }
  return (
    <section
      className="sv-catalogue wf-sales-catalogue"
      aria-label="Inventory"
      data-figma-node="2188:13386"
    >
      {customerControl}
      <div className="tf-approved-context-search">
        <ApprovedIcon name="search" />
        <input
          aria-label="Search sales inventory"
          placeholder="Search products"
          value={visit.filters.query}
          onChange={(event) =>
            update((visit) => {
              visit.filters.query = event.target.value;
            })
          }
        />
        <button aria-label="Scan sales item" onClick={scan}>
          <ApprovedIcon name="scan" />
        </button>
      </div>
      {catalogue.items.length || catalogue.loading ? <div className="final-catalogue-tools">
        {filterCount ? (
          <Button
            variant="navigation"
            className="final-clear-applied"
            onClick={() =>
              update((v) => {
                v.filters = clearCatalogueFacets(v.filters);
              })
            }
          >
            Clear filters
          </Button>
        ) : null}
        <span className="tf-filter-tool">
          <IconButton
            icon="filter"
            label="Filter sales inventory"
            aria-haspopup="dialog"
            aria-expanded={panel === "filter"}
            onClick={() => setPanel(panel === "filter" ? null : "filter")}
          />
          {filterCount ? (
            <span className="final-filter-count">{filterCount}</span>
          ) : null}
        </span>
        <IconButton
          icon="sort"
          label="Sort sales inventory"
          aria-haspopup="dialog"
          aria-expanded={panel === "sort"}
          onClick={() => setPanel(panel === "sort" ? null : "sort")}
        />
      </div> : null}
      {panel ? (
        <CatalogueFilters
          key={panel}
          applied={visit.filters}
          options={catalogue.facets}
          locations={(workspace.data?.locations || []).filter(
            (l) => l.company_entity_id === entity,
          )}
          sellingLocation={String(visit.document.h.godown)}
          apply={(value) =>
            update((v) => {
              v.filters = value;
            })
          }
          sortOnly={panel === "sort"}
          onClose={closePanel}
        />
      ) : null}
      {catalogue.error ? (
        <p className="retail-error" role="alert">
          {catalogue.error}
          <Button onClick={catalogue.retry}>Retry</Button>
        </p>
      ) : null}
      {catalogue.loading ? (
        <Empty title="Loading inventory…" />
      ) : !catalogue.items.length && !catalogue.error ? (
        <div className="sales-v2-catalogue-empty" data-figma-node="2440:7704">
          <h2>{catalogue.catalogueSize || visit.filters.query ? "No matching products" : "No stock available here"}</h2>
          <p>{visit.filters.query ? `No products match “${visit.filters.query}”. Try a different search or clear your filters.` : "Try different filters or check the selected stock location."}</p>
          {visit.filters.query || filterCount ? <button type="button" className="sales-v2-empty-clear" onClick={()=>update(v=>{v.filters={...clearCatalogueFacets(v.filters),query:""};})}><span><strong>Clear search</strong><span>Clear ›</span></span><small>Show all products again</small></button> : null}
        </div>
      ) : (
        <div className="wf-catalogue-grid">
          {catalogue.items.map((item) => {
            const selected = visit.document.lines.filter(
                (line) =>
                  line.pid === item.product.id &&
                  !line.service &&
                  !line.reference,
              ),
              quantity = selected.reduce(
                (sum, line) => sum + number(line.qty),
                0,
              ),
              variant = selected
                .map((line) => String(line.variant || ""))
                .filter(Boolean);
            return (
              <article
                key={item.product.id}
                className="wf-catalogue-card"
                data-figma-node="2188:13401"
                data-stock-state={
                  item.stock.here > 0
                    ? "available"
                    : item.stock.elsewhere > 0
                      ? "elsewhere"
                      : "unavailable"
                }
                data-price-known={item.line.priceKnown !== false}
              >
                <div className="wf-product-media">
                  <button
                    className="wf-product-image"
                    onClick={() => details(item)}
                    aria-label={`View ${item.product.title}`}
                  >
                    <Photo
                      icon={<span className="wf-no-photo">No photo</span>}
                      src={
                        byId.get(item.product.id)?.photoUrl || item.line.photo
                      }
                    />
                  </button>
                  <button
                    className="wf-reaction wf-like"
                    aria-label={`Save ${item.product.title} for customer`}
                    aria-pressed={visit.reactions[item.product.id] === "like"}
                    onClick={() => {
                      if (!visit.document.h.party) {
                        saveForCustomer?.(item.product.id);
                        return;
                      }
                      update((visit) => {
                        const prior = visit.reactions[item.product.id];
                        setReaction(visit, item.product.id, "like");
                        retailVisitEvent(
                          visit,
                          prior === "like" ? "unsaved" : "saved",
                          item.product.id,
                        );
                      });
                    }}
                  >
                    <img
                      src="/approved/icons/like.svg"
                      width="17"
                      height="17"
                      alt=""
                    />
                  </button>
                  <button
                    className="wf-reaction wf-dislike"
                    aria-label={`Pass on ${item.product.title}`}
                    aria-pressed={visit.reactions[item.product.id] === "pass"}
                    onClick={() =>
                      update((visit) =>
                        setReaction(visit, item.product.id, "pass"),
                      )
                    }
                  >
                    <img
                      src="/approved/icons/dislike.svg"
                      width="17"
                      height="17"
                      alt=""
                    />
                  </button>
                  {!item.stock.here ? <span className="wf-stock-state">{!item.stock.elsewhere&&!item.stock.reserved?'Out of stock':item.stock.label}</span> : quantity>0&&variant.length ? (
                    <span className="wf-variant-badge">
                      {[...new Set(variant)].join(" / ").replaceAll(' · ',' / ')}
                    </span>
                  ) : null}
                </div>
                <button
                  className="wf-product-name"
                  onClick={() => details(item)}
                  title={item.product.title}
                >
                  {item.product.title}
                </button>
                <small className="wf-price">
                  {item.line.priceKnown === false
                    ? "Price not set"
                    : `From ${money(Number(item.line.rate))}`}
                </small>
                <small className="wf-code" title={item.line.code || undefined}>
                  {item.line.code || "Code not set"}
                </small>
                {item.line.priceKnown === false ? (
                  <div className="wf-card-quantity wf-review-price">
                    <IconButton
                      icon="plus"
                      surface="inset"
                      label={`Review price for ${item.product.title}`}
                      title="Review item before adding to cart"
                      onClick={() => details(item)}
                    />
                  </div>
                ) : (
                  <div className="wf-card-quantity">
                    {quantity > 0 ? (
                      <IconButton
                        icon="minus"
                        surface="inset"
                        label={`Decrease ${item.product.title}`}
                        disabled={!ready || quantity <= 0}
                        onClick={() => decrement(item.product.id)}
                      />
                    ) : (
                      <span />
                    )}
                    {quantity > 0 ? (
                      <output aria-label={`Selected ${item.product.title}`}>
                        {quantity}
                      </output>
                    ) : null}
                    {item.line.colourways ? (
                      <IconButton
                        icon="plus"
                        surface="inset"
                        label={`Choose colourway for ${item.product.title}`}
                        title="Each colourway is sold from its own stock"
                        disabled={!item.stock.here || !ready}
                        onClick={() => details(item)}
                      />
                    ) : (
                    <IconButton
                      icon="plus"
                      surface="inset"
                      label={`Add ${item.product.title}`}
                      disabled={
                        !item.stock.here ||
                        !ready ||
                        quantity >= item.stock.here
                      }
                      onClick={() => add(item)}
                    />
                    )}
                  </div>
                )}
              </article>
            );
          })}
          {catalogue.hasMore ? (
            <Button
              disabled={catalogue.loadingMore}
              onClick={() => void catalogue.loadMore()}
            >
              Show more items
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
