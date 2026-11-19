/** One candidate is one real product variant. Never combine facets across siblings. */
export type CatalogueFacets = {
  categories?: string[];
  colours?: string[];
  sizes?: string[];
  fabrics?: string[];
  locations?: string[];
  availability?: string[];
  minPrice?: string;
  sort?: "name" | "price-asc" | "price-desc";
};
export type FacetOptions = {
  categories: string[];
  colours: string[];
  sizes: string[];
  fabrics: string[];
};
export type VariantFacts = {
  category: string;
  colour: string;
  size: string;
  fabric: string;
  price: number | null;
  stock: Record<string, number>;
};
const norm = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLocaleLowerCase();
export function actualVariantFacts(
  product: Record<string, any>,
  master?: Record<string, any>,
): Omit<VariantFacts, "price" | "stock"> {
  const meta = product.metadata || {};
  return {
    category: String(product.category || master?.category || ""),
    colour: String(
      product.colour ??
        product.color ??
        meta.colour ??
        meta.color ??
        master?.colour ??
        "",
    ),
    size: String(product.size ?? meta.size ?? master?.size ?? ""),
    fabric: String(product.fabric ?? meta.fabric ?? master?.fabric ?? ""),
  };
}
export function sellingPrice(
  retail: unknown,
  wholesale: unknown,
  channel: unknown,
): number | null {
  const value = channel === "Wholesale" ? (wholesale ?? retail) : retail;
  return value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value)) ||
    Number(value) < 0
    ? null
    : Number(value);
}
export function matchesVariant(
  f: CatalogueFacets & { category?: string; maxPrice?: number | string | null },
  v: VariantFacts,
  sellingLocation: string,
) {
  const choices = (values: string[] | undefined, value: string) =>
    !values?.length || values.some((x) => norm(x) === norm(value));
  if (
    !choices(
      f.categories?.length ? f.categories : f.category ? [f.category] : [],
      v.category,
    ) ||
    !choices(f.colours, v.colour) ||
    !choices(f.sizes, v.size) ||
    !choices(f.fabrics, v.fabric)
  )
    return false;
  const min =
      f.minPrice == null || f.minPrice === "" ? null : Number(f.minPrice),
    max = f.maxPrice == null || f.maxPrice === "" ? null : Number(f.maxPrice);
  if (
    (min !== null || max !== null) &&
    (v.price === null ||
      (min !== null && v.price < min) ||
      (max !== null && v.price > max))
  )
    return false;
  const locations = f.locations?.length ? f.locations : [sellingLocation];
  const here = locations.reduce((sum, id) => sum + (v.stock[id] || 0), 0),
    elsewhere = Object.entries(v.stock).some(
      ([id, qty]) => !locations.includes(id) && qty > 0,
    );
  // Explicit browsing locations require eligible stock there, without changing the sale source.
  if (
    f.locations?.length &&
    !f.availability?.includes("unavailable") &&
    !f.availability?.includes("elsewhere") &&
    here <= 0
  )
    return false;
  return (
    !f.availability?.length ||
    f.availability.some((value) =>
      value === "here"
        ? here > 0
        : value === "elsewhere"
          ? here <= 0 && elsewhere
          : value === "unavailable"
            ? here <= 0 && !elsewhere
            : false,
    )
  );
}
export function variantOptions(values: VariantFacts[]): FacetOptions {
  const list = (key: "category" | "colour" | "size" | "fabric") =>
    Array.from(
      new Map(
        values.filter((v) => v[key]).map((v) => [norm(v[key]), v[key]]),
      ).values(),
    ).sort((a, b) => a.localeCompare(b));
  return {
    categories: list("category"),
    colours: list("colour"),
    sizes: list("size"),
    fabrics: list("fabric"),
  };
}
export function compareVariantPrice(
  a: number | null,
  b: number | null,
  direction: "price-asc" | "price-desc",
) {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return direction === "price-desc" ? b - a : a - b;
}
export function filterCatalogueCandidates<
  T extends {
    product: Record<string, any>;
    line: {
      rate: number;
      retailRate?: number;
      wholesaleRate?: number | null;
      priceKnown?: boolean;
    };
    variants?: VariantFacts[];
    stock?: {
      here: number;
      elsewhere: number;
      reserved: number;
      label: string;
    };
  },
>(
  items: T[],
  f: CatalogueFacets & { category?: string; maxPrice?: number | string | null },
  location: string,
  channel: unknown,
): T[] {
  return items
    .flatMap((item) => {
      const grouped = new Map<string, VariantFacts>();
      for (const variant of item.variants || []) {
        const key = JSON.stringify([
          variant.category,
          variant.colour,
          variant.size,
          variant.fabric,
          variant.price,
        ]);
        const prior = grouped.get(key);
        if (prior) {
          for (const [id, qty] of Object.entries(variant.stock))
            prior.stock[id] = (prior.stock[id] || 0) + qty;
        } else grouped.set(key, { ...variant, stock: { ...variant.stock } });
      }
      const facts = [...grouped.values()];
      const matches = facts.filter((v) =>
        matchesVariant(
          f,
          {
            ...v,
            price:
              channel === "Wholesale"
                ? sellingPrice(v.price, item.line.wholesaleRate, channel)
                : v.price,
          },
          location,
        ),
      );
      if (!matches.length) return [];
      const prices = matches
        .map((v) => sellingPrice(v.price, item.line.wholesaleRate, channel))
        .filter((n): n is number => n !== null);
      const quantities = matches.reduce<Record<string, number>>(
        (totals, variant) => {
          for (const [id, qty] of Object.entries(variant.stock))
            totals[id] = (totals[id] || 0) + qty;
          return totals;
        },
        {},
      );
      const here = quantities[location] || 0,
        elsewhere = Object.entries(quantities).reduce(
          (sum, [id, qty]) => sum + (id !== location ? qty : 0),
          0,
        );
      return [
        {
          ...item,
          variants: matches,
          ...(item.stock
            ? {
                stock: {
                  ...item.stock,
                  here,
                  elsewhere,
                  label: here
                    ? `${here} available here`
                    : elsewhere
                      ? `${elsewhere} available elsewhere`
                      : "Unavailable",
                },
              }
            : {}),
          line: {
            ...item.line,
            variant: [
              ...new Set(
                matches.map((v) =>
                  [v.colour, v.size].filter(Boolean).join(" · "),
                ),
              ),
            ]
              .filter(Boolean)
              .join(" / "),
            rate: prices.length ? Math.min(...prices) : 0,
            priceKnown: prices.length > 0,
          },
        },
      ];
    })
    .sort((a, b) => {
      const order =
        f.sort && f.sort !== "name"
          ? compareVariantPrice(
              a.line.priceKnown === false ? null : a.line.rate,
              b.line.priceKnown === false ? null : b.line.rate,
              f.sort,
            )
          : 0;
      return (
        order ||
        String(a.product.title).localeCompare(String(b.product.title)) ||
        String(a.product.id).localeCompare(String(b.product.id))
      );
    });
}
export function clearCatalogueFacets<
  T extends {
    query: string;
    category: string;
    occasion: string;
    liked: boolean;
    maxPrice: string;
  },
>(filters: T): T {
  return {
    ...filters,
    category: "",
    occasion: "",
    liked: false,
    maxPrice: "",
    minPrice: "",
    categories: [],
    colours: [],
    sizes: [],
    fabrics: [],
    locations: [],
    availability: [],
  };
}
