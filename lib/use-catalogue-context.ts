"use client";
import { useEffect, useState } from "react";
import type { CatalogueContext } from "./item-master-contract";
export function useCatalogueContext(id: string) {
  const [data, setData] = useState<CatalogueContext | null>(null),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    if (!id) return () => controller.abort();
    void fetch(`/api/item-master?product=${encodeURIComponent(id)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error || "Catalogue unavailable");
        return b as CatalogueContext;
      })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [id, version]);
  return { data, error, reload: () => setVersion((v) => v + 1) };
}
