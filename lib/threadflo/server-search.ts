"use client";
import { useEffect, useState } from "react";

export type SearchHit = { id: string; title: string; meta: string; group: "Products" | "Parties" | "Records"; href: string; text: string; photo?: string };
type Allowed = { products: boolean; suppliers: boolean; karigars: boolean; customers: boolean };

const json = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { cache: "no-store", credentials: "include", signal });
  if (response.status === 403) return null; // hidden for this role: not a failure
  if (!response.ok) throw Error("unavailable");
  return response.json();
};

/**
 * Global search across the whole business through the screens' own indexed,
 * permission-checked server reads (Item Master, contacts, customers and sales
 * invoices). The device snapshot holds only the most recent records, so local
 * matches alone would miss older products, parties and bills.
 */
export function useServerSearch(query: string, entity: string, allowed: Allowed) {
  const [state, setState] = useState<{ key: string; rows: SearchHit[]; busy: boolean; failed: boolean }>({ key: "", rows: [], busy: false, failed: false });
  const q = query.trim();
  const key = JSON.stringify([q, entity, allowed]);
  useEffect(() => {
    if (q.length < 2 || !entity) {
      setState({ key, rows: [], busy: false, failed: false });
      return;
    }
    const controller = new AbortController();
    setState((current) => ({ key, rows: current.key === key ? current.rows : [], busy: true, failed: false }));
    const timer = setTimeout(() => {
      const enc = encodeURIComponent;
      const tasks: Promise<SearchHit[]>[] = [];
      if (allowed.products)
        tasks.push(json(`/api/item-master?entity=${enc(entity)}&q=${enc(q)}&category=&offset=0&view=inventory`, controller.signal).then((b) =>
          (b?.rows || []).map((r: { id: string; title: string; code?: string; available?: number | null; category?: string }) => ({
            id: r.id, title: r.title, meta: [r.code, r.available != null ? `${r.available} available` : r.category].filter(Boolean).join(" · "),
            group: "Products" as const, href: `/more/products/${r.id}`, text: "",
          }))));
      for (const kind of ["suppliers", "karigars"] as const)
        if (allowed[kind])
          tasks.push(json(`/api/workspace/contacts?entity=${enc(entity)}&kind=${kind}&q=${enc(q)}&offset=0`, controller.signal).then((b) =>
            (b?.rows || []).map((r: { id: string; name: string; phone?: string | null }) => ({
              id: r.id, title: r.name, meta: [kind === "suppliers" ? "Supplier" : "Job worker", r.phone].filter(Boolean).join(" · "),
              group: "Parties" as const, href: `/more/parties/${r.id}`, text: "",
            }))));
      if (allowed.customers)
        tasks.push(json(`/api/workspace/customers?entity=${enc(entity)}&q=${enc(q)}&offset=0`, controller.signal).then((b) =>
          (b?.customers || []).map((r: { id: string; name: string; phone?: string; code?: string }) => ({
            id: r.id, title: r.name, meta: ["Customer", r.code, r.phone].filter(Boolean).join(" · "),
            group: "Parties" as const, href: `/more/customers/${r.id}`, text: "",
          }))));
      tasks.push(json(`/api/sales/invoices?entity=${enc(entity)}&q=${enc(q)}&offset=0`, controller.signal).then((b) =>
        (b?.rows || []).map((r: { id: string; reference?: string; customer?: string; date?: string; href?: string }) => ({
          id: r.id, title: [r.reference, r.customer].filter(Boolean).join(" · "), meta: ["Sale", r.date].filter(Boolean).join(" · "),
          group: "Records" as const, href: r.href || `/r/${enc(r.id)}`, text: "",
        }))));
      void Promise.allSettled(tasks).then((results) => {
        if (controller.signal.aborted) return;
        const rows = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
        setState({ key, rows, busy: false, failed: results.some((r) => r.status === "rejected") });
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, q, entity, allowed.products, allowed.suppliers, allowed.karigars, allowed.customers]);
  return state.key === key ? state : { rows: [], busy: q.length >= 2 && Boolean(entity), failed: false };
}
