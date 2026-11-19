"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import {
  clearCatalogueFacets,
  type FacetOptions,
} from "@/lib/threadflo/catalogue-filters";
import { Button } from "../ui";
type Filters = SalesVisit["filters"];
const facets = [
  ["categories", "Category", "All categories"],
  ["colours", "Colour", "All colours"],
  ["sizes", "Size", "All sizes"],
  ["price", "Price", "Any price"],
  ["fabrics", "Fabric", "All fabrics"],
  ["locations", "Stock location", "Selling location"],
  ["availability", "Availability", "All items"],
] as const;
type Facet = (typeof facets)[number][0];
export function CatalogueFilters({
  anchor,
  applied,
  options,
  locations,
  sellingLocation,
  apply,
  onClose,
  sortOnly = false,
}: {
  anchor: RefObject<HTMLButtonElement>;
  applied: Filters;
  options?: FacetOptions;
  locations: { id: string; name: string }[];
  sellingLocation: string;
  apply: (value: Filters) => void;
  onClose: () => void;
  sortOnly?: boolean;
}) {
  const [draft, setDraft] = useState(() => ({
      ...structuredClone(applied),
      categories: applied.categories?.length
        ? applied.categories
        : applied.category
          ? [applied.category]
          : [],
      category: "",
    })),
    [facet, setFacet] = useState<Facet | null>(null),
    [numeric, setNumeric] = useState(false),
    [position, setPosition] = useState({
      left: 0,
      top: 0,
      width: 350,
      maxHeight: 356,
    });
  const ref = useRef<HTMLDivElement>(null),
    title = useId();
  useLayoutEffect(() => {
    const element = ref.current,
      button = anchor.current;
    if (!element || !button) return;
    const place = () => {
      const app = button.closest(".tf-app")!.getBoundingClientRect(),
        rect = button.getBoundingClientRect(),
        viewport = window.visualViewport,
        topLimit = (viewport?.offsetTop || 0) + 8,
        bottom = Math.min(
          (viewport?.height || window.innerHeight) +
            (viewport?.offsetTop || 0) -
            8,
          document.querySelector(".sv-footer")?.getBoundingClientRect().top ??
            window.innerHeight - 8,
        );
      const width = Math.min(350, app.width - 40, window.innerWidth - 16),
        height = Math.min(sortOnly ? 190 : 406, bottom - topLimit),
        desired = rect.bottom - 8;
      setPosition({
        left: Math.max(
          8,
          Math.min(app.left + 20, window.innerWidth - width - 8),
        ),
        top: Math.max(topLimit, Math.min(desired, bottom - height)),
        width,
        maxHeight: height,
      });
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [anchor, facet, numeric, sortOnly]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    const outside = (e: PointerEvent) => {
      if (
        !ref.current?.contains(e.target as Node) &&
        !anchor.current?.contains(e.target as Node)
      )
        onClose();
    };
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      previous?.focus();
    };
  }, [anchor, onClose]);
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
  const root = anchor.current?.closest(".tf-app");
  if (!root) return null;
  return createPortal(
    <div
      ref={ref}
      className="final-filter-popover"
      role="dialog"
      aria-labelledby={title}
      style={position}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
        if (e.key === "Tab") {
          const list = [
            ...e.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled),input:not(:disabled)",
            ),
          ];
          const first = list[0],
            last = list[list.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <header>
        <h2 id={title}>
          {sortOnly
            ? "Sort"
            : facet
              ? facets.find(([key]) => key === facet)?.[1]
              : "Filters"}
        </h2>
        {facet ? (
          <button
            className="final-filter-back"
            onClick={() => {
              setFacet(null);
              setNumeric(false);
            }}
          >
            Back
          </button>
        ) : !sortOnly ? (
          <button
            className="final-filter-back"
            aria-label="Reset filter choices"
            onClick={() => setDraft(clearCatalogueFacets(draft))}
          >
            Clear
          </button>
        ) : null}
        <button
          aria-label="Close filters"
          className="final-filter-close"
          onClick={onClose}
        >
          <img
            src="/approved/icons/return-close.svg"
            width="20"
            height="20"
            alt=""
          />
        </button>
      </header>
      <div className="final-filter-options">
        {sortOnly ? (
          (
            [
              ["name", "Name A–Z"],
              ["price-asc", "Price low–high"],
              ["price-desc", "Price high–low"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className="final-filter-option"
              aria-pressed={(draft.sort || "name") === value}
              onClick={() => setDraft({ ...draft, sort: value })}
            >
              <span>{label}</span>
              {(draft.sort || "name") === value ? (
                <img
                  src="/approved/icons/filter-check.svg"
                  width="20"
                  height="20"
                  alt="Selected"
                />
              ) : null}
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
                className="final-filter-option"
                key={value}
                aria-pressed={draft.maxPrice === value}
                onClick={() => {
                  setNumeric(false);
                  setDraft({ ...draft, maxPrice: value });
                }}
              >
                <span>{label}</span>
                {draft.maxPrice === value ? (
                  <img
                    src="/approved/icons/filter-check.svg"
                    width="20"
                    height="20"
                    alt="Selected"
                  />
                ) : null}
              </button>
            ))}
            <button
              className="final-filter-option"
              onClick={() => setNumeric(true)}
            >
              Enter maximum…
            </button>
            {numeric ? (
              <label className="final-price-entry">
                Maximum price
                <input
                  autoFocus
                  aria-label="Maximum price"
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
              className="final-filter-option"
              aria-pressed={!draft[facet]?.length}
              onClick={() => setDraft({ ...draft, [facet]: [] })}
            >
              {facets.find(([key]) => key === facet)?.[2]}
            </button>
            {values.map(({ value, label }) => (
              <button
                key={value}
                className="final-filter-option"
                aria-pressed={draft[facet]?.includes(value) || false}
                onClick={() => toggle(value)}
              >
                <span>{label}</span>
                {draft[facet]?.includes(value) ? (
                  <img
                    src="/approved/icons/filter-check.svg"
                    width="20"
                    height="20"
                    alt="Selected"
                  />
                ) : null}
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
                className="final-filter-summary"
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
            <button
              className="final-filter-clear"
              onClick={() => setDraft(clearCatalogueFacets(draft))}
            >
              Clear filters
            </button>
          </>
        )}
      </div>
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
    </div>,
    root,
  );
}
