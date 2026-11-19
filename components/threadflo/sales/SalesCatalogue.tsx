"use client";
import { retailVisitEvent, setReaction } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { useCallback,useRef,useState,useMemo, type ReactNode } from "react";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import { SlidersHorizontal } from "lucide-react";
import { ApprovedIcon } from "../ApprovedIcon";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { CatalogueItem, useSalesCatalogue } from "./useSalesCatalogue";
import { Photo, Button, Empty, money } from "../ui";
import {CatalogueFilters} from './CatalogueFilters';
import {clearCatalogueFacets} from '@/lib/threadflo/catalogue-filters';
import {useSalesWorkspace} from './useSalesCatalogue';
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
  scan:()=>void;
}) {
  const filterAnchor=useRef<HTMLButtonElement>(null),sortAnchor=useRef<HTMLButtonElement>(null),[popover,setPopover]=useState<'filter'|'sort'|null>(null),workspace=useSalesWorkspace();
  const closePopover=useCallback(()=>setPopover(null),[]);
  const filterCount=['categories','colours','sizes','fabrics','locations','availability'].reduce((n,key)=>n+((visit.filters as any)[key]?.length||0),0)+(visit.filters.maxPrice?1:0)+(visit.filters.category?1:0);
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
          <ApprovedIcon name="scan"/>
        </button>
      </div>
      <div className="final-catalogue-tools">{filterCount?<button className="final-clear-applied" onClick={()=>update(v=>{v.filters=clearCatalogueFacets(v.filters);})}>Clear filters</button>:null}<button ref={filterAnchor} aria-label="Filter sales inventory" aria-expanded={popover==='filter'} onClick={()=>setPopover(popover==='filter'?null:'filter')}><img src="/approved/icons/filter.svg" width="20" height="20" alt=""/>{filterCount?<span className="final-filter-count">{filterCount}</span>:null}</button><button ref={sortAnchor} aria-label="Sort sales inventory" aria-expanded={popover==='sort'} onClick={()=>setPopover(popover==='sort'?null:'sort')}><img src="/approved/icons/sort.svg" width="20" height="20" alt=""/></button></div>
      {popover?<CatalogueFilters key={popover} anchor={popover==='filter'?filterAnchor:sortAnchor} applied={visit.filters} options={catalogue.facets} locations={(workspace.data?.locations||[]).filter(l=>l.company_entity_id===entity)} sellingLocation={String(visit.document.h.godown)} apply={value=>update(v=>{v.filters=value;})} sortOnly={popover==='sort'} onClose={closePopover}/>:null}
      {catalogue.error ? (
        <p className="retail-error" role="alert">
          {catalogue.error}
          <Button onClick={catalogue.retry}>Retry</Button>
        </p>
      ) : null}
      {catalogue.loading ? (
        <Empty title="Loading inventory…" />
      ) : !catalogue.items.length && !catalogue.error ? (
        <Empty
          title={
            catalogue.catalogueSize
              ? "No matching items"
              : "No stock available here"
          }
        >
          <Button onClick={request}>Save customer request</Button>
          <Button
            onClick={() =>
              update((visit) => {
                visit.filters = clearCatalogueFacets(visit.filters);
              })
            }
          >
            Clear filters
          </Button>
        </Empty>
      ) : (
        <div className="sv-products">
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
                className="sv-product wf-catalogue-card"
                data-figma-node="2188:13401"
              >
                <div className="sv-product-media">
                  <button
                    className="sv-product-image"
                    onClick={() => details(item)}
                    aria-label={`View ${item.product.title}`}
                  >
                    <Photo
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
                  {variant.length ? (
                    <span className="wf-variant-badge">
                      {[...new Set(variant)].join(" / ")}
                    </span>
                  ) : item.line.variant ? (
                    <span className="wf-variant-badge">
                      {item.line.variant}
                    </span>
                  ) : null}
                </div>
                <button
                  className="sv-name-button"
                  onClick={() => details(item)}
                >
                  {item.product.title}
                </button>
                <small className="wf-price">
                  {item.line.priceKnown===false?'Price not set':`From ${money(Number(item.line.rate))}`}
                </small>
                <small className="wf-code" title={item.line.code || undefined}>
                  {item.line.code || "Code not set"}
                </small>
                <div className="wf-card-quantity">
                  <button
                    aria-label={`Decrease ${item.product.title}`}
                    disabled={!ready || quantity <= 0}
                    onClick={() => decrement(item.product.id)}
                  >
                    <img
                      src="/approved/icons/minus.svg"
                      width="17"
                      height="17"
                      alt=""
                    />
                  </button>
                  <output aria-label={`Selected ${item.product.title}`}>
                    {quantity}
                  </output>
                  <button
                    aria-label={`Add ${item.product.title}`}
                    disabled={
                      !item.stock.here || !ready || quantity >= item.stock.here
                    }
                    onClick={() => add(item)}
                  >
                    <img
                      src="/approved/icons/plus.svg"
                      width="17"
                      height="17"
                      alt=""
                    />
                  </button>
                </div>
                {!item.stock.here ? (
                  <small className="wf-stock-state">{item.stock.label}</small>
                ) : null}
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
