"use client";
import { useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import {
  clearCatalogueFacets,
  type FacetOptions,
} from "@/lib/threadflo/catalogue-filters";
import { Button, IconButton, Sheet } from "../ui";
import "./catalogue-filters.css";

type Filters = SalesVisit["filters"];
const facets = [
  ["categories", "Category", "All categories", "2230:788"],
  ["colours", "Colour", "All colours", "2230:815"],
  ["sizes", "Size", "All sizes", "2230:842"],
  ["price", "Price", "Any price", "2230:873"],
  ["fabrics", "Fabric", "All fabrics", "2230:900"],
  ["locations", "Stock location", "Selling location", "2230:923"],
  ["availability", "Availability", "All items", "2230:943"],
] as const;
type Facet = (typeof facets)[number][0];

/** 2268:237 supersedes all anchored/inline filter frames. Only Show items applies. */
export function CatalogueFilters({
  applied,
  options,
  locations,
  sellingLocation,
  apply,
  onClose,
  sortOnly = false,
}: {
  applied: Filters;
  options?: FacetOptions;
  locations: { id: string; name: string }[];
  sellingLocation: string;
  apply: (value: Filters) => void;
  onClose: () => void;
  sortOnly?: boolean;
}) {
  const [draft, setDraft] = useState<Filters>(() => ({
    ...structuredClone(applied),
    categories: applied.categories?.length
      ? [...applied.categories]
      : applied.category
        ? [applied.category]
        : [],
    category: "",
  }));
  const [facet, setFacet] = useState<Facet | null>(null),
    [numeric, setNumeric] = useState(false);
  const back = () => {
    setFacet(null);
    setNumeric(false);
  };
  const values =
    facet === "locations"
      ? locations.map((l) => ({ value: l.id, label: l.name }))
      : facet === "availability"
        ? [
            { value: "here", label: "Available here" },
            { value: "elsewhere", label: "Available elsewhere" },
            { value: "unavailable", label: "Unavailable" },
          ]
        : facet && facet !== "price"
          ? (options?.[facet] || []).map((value) => ({ value, label: value }))
          : [];
  function toggle(value: string) {
    if (!facet || facet === "price") return;
    setDraft((d) => ({
      ...d,
      [facet]: (d[facet] || []).includes(value)
        ? (d[facet] || []).filter((v) => v !== value)
        : [...(d[facet] || []), value],
    }));
  }
  function summary(key: Facet, fallback: string) {
    if (key === "price")
      return draft.maxPrice
        ? `Up to ₹${Number(draft.maxPrice).toLocaleString("en-IN")}`
        : fallback;
    const choices = draft[key] || [];
    return choices.length
      ? choices
          .map((value) =>
            key === "locations"
              ? locations.find((l) => l.id === value)?.name ||
                "Unavailable location"
              : key === "availability"
                ? {
                    here: "Available here",
                    elsewhere: "Elsewhere",
                    unavailable: "Unavailable",
                  }[value] || value
                : value,
          )
          .join(", ")
      : key === "locations"
        ? locations.find((l) => l.id === sellingLocation)?.name || fallback
        : fallback;
  }
  const priceInvalid =
    draft.maxPrice !== "" &&
    (!Number.isFinite(Number(draft.maxPrice)) || Number(draft.maxPrice) < 0);
  const hasChoices = facets.some(([key]) =>
    key === "price" ? Boolean(draft.maxPrice) : Boolean(draft[key]?.length),
  );
  const selected = (
    <img src="/approved/icons/filter-check.svg" width="18" height="18" alt="" />
  );
  return (
    <Sheet
      compact
      title={
        sortOnly
          ? "Sort"
          : facet
            ? facets.find(([key]) => key === facet)![1]
            : "Filters"
      }
      className={!sortOnly && (!facet || facet === "categories") ? "sales-catalogue-filter-panel" : ""}
      onClose={onClose}
      onBack={facet && facet !== "categories" ? back : undefined}
      headerAction={
        facet === "categories" ? (
          <IconButton icon="return-close" label="Back to filters" onClick={back} />
        ) : facet ? (
          <Button variant="navigation" onClick={back} disabled={priceInvalid}>
            Done
          </Button>
        ) : undefined
      }
    >
      <div
        className="tf-filter-options"
        data-figma-node={
          numeric
            ? "2235:98"
            : facet
              ? facets.find(([key]) => key === facet)![3]
              : "2268:237"
        }
      >
        {sortOnly ? (
          (
            [
              ["name", "Name A–Z"],
              ["price-asc", "Price low–high"],
              ["price-desc", "Price high–low"],
            ] as const
          ).map(([value, label]) => (
            <button
              type="button"
              key={value}
              className="tf-filter-option"
              aria-pressed={(draft.sort || "name") === value}
              onClick={() => setDraft({ ...draft, sort: value })}
            >
              <span>{label}</span>
              {(draft.sort || "name") === value ? selected : null}
            </button>
          ))
        ) : facet === "price" ? (
          <>
            {[
              ["", "Any price"],
              ["1000", "Up to ₹1,000"],
              ["1500", "Up to ₹1,500"],
              ["2000", "Up to ₹2,000"],
            ].map(([value, label]) => (
              <button
                type="button"
                className="tf-filter-option"
                key={value}
                aria-pressed={draft.maxPrice === value}
                onClick={() => {
                  setNumeric(false);
                  setDraft({ ...draft, maxPrice: value });
                }}
              >
                <span>{label}</span>
                {draft.maxPrice === value ? selected : null}
              </button>
            ))}
            <button
              type="button"
              className="tf-filter-option"
              onClick={() => setNumeric(true)}
            >
              Enter maximum…
            </button>
            {numeric ? (
              <label className="tf-filter-price">
                Maximum price
                <input
                  autoFocus
                  aria-label="Maximum price"
                  aria-invalid={priceInvalid}
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={draft.maxPrice}
                  onChange={(e) =>
                    setDraft({ ...draft, maxPrice: e.target.value })
                  }
                />
              </label>
            ) : null}
            {priceInvalid ? <p role="alert">Enter a valid price.</p> : null}
          </>
        ) : facet ? (
          <>
            <button
              type="button"
              className="tf-filter-option"
              aria-pressed={!draft[facet]?.length}
              onClick={() => setDraft({ ...draft, [facet]: [] })}
            >
              <span>{facets.find(([key]) => key === facet)![2]}</span>
              {!draft[facet]?.length ? selected : null}
            </button>
            {values.map(({ value, label }) => (
              <button
                type="button"
                key={value}
                className="tf-filter-option"
                aria-pressed={draft[facet]?.includes(value) || false}
                onClick={() => toggle(value)}
              >
                <span>{label}</span>
                {draft[facet]?.includes(value) ? selected : null}
              </button>
            ))}
            {!values.length ? (
              <p className="tf-cap">No values available.</p>
            ) : null}
          </>
        ) : (
          <>
            {facets.map(([key, label, fallback]) => (
              <button
                type="button"
                className={`tf-filter-summary ${key === "locations" ? "tf-filter-stock" : ""}`}
                key={key}
                onClick={() => setFacet(key)}
              >
                <span>{label}</span>
                <small>{summary(key, fallback)}</small>
                <img
                  src="/approved/icons/filter-chevron.svg"
                  width="16"
                  height="16"
                  alt=""
                />
              </button>
            ))}
            {hasChoices ? (
              <Button
                variant="navigation"
                onClick={() => setDraft(clearCatalogueFacets(draft))}
              >
                Clear filters
              </Button>
            ) : null}
          </>
        )}
      </div>
      {!facet || facet === "categories" ? (
        <Button
          variant="primary"
          disabled={priceInvalid}
          onClick={() => {
            apply(draft);
            onClose();
          }}
        >
          Show items
        </Button>
      ) : null}
    </Sheet>
  );
}
