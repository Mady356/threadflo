import type { ShareOption } from "./types";

/** Every available default, or the first available option when nothing is marked. */
export function startingIds(options: ShareOption[]) {
  const available = options.filter((o) => !o.unavailable);
  const defaults = available.filter((o) => o.defaultSelected);
  return (defaults.length ? defaults : available.slice(0, 1)).map((o) => o.id);
}

export function startingAssets(options: ShareOption[], ids: string[]) {
  return options.filter((o) => ids.includes(o.id)).flatMap((o) => (o.defaultAssets === "all" ? o.assets || [] : (o.assets || []).slice(0, 1)).map((a) => a.id));
}
