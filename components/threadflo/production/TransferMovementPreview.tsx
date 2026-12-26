"use client";

import { useEffect, useState } from "react";
import type { Stock } from "@/lib/production/workspace";

function stockIdentity(row: Stock) {
  const variant = (row as Stock & { variant_id?: string }).variant_id;
  return JSON.stringify([
    row.product_id,
    variant || "",
    row.sku || "",
    row.metadata?.pieceColour || "",
    row.metadata?.pieceSize || "",
    row.metadata?.unit || "pcs",
  ]);
}

async function available(
  entity: string,
  location: string,
  product: string,
  identity: string,
  signal: AbortSignal,
) {
  let offset = 0,
    total = 0;
  const seen = new Set<string>();
  // A very large or changing projection can still show the exact movement delta.
  for (let page = 0; page < 8; page++) {
    const params = new URLSearchParams({
      entity,
      location,
      product,
      mode: "available",
      scope: "store",
      offset: String(offset),
    });
    const response = await fetch("/api/production/stock/search?" + params, {
      signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (!Array.isArray(body?.stocks)) return null;
    for (const row of body.stocks as Stock[]) {
      if (!row || !row.id || seen.has(row.id) || !Number.isFinite(row.quantity))
        return null;
      seen.add(row.id);
      if (
        row.location_id === location &&
        row.status === "in_stock" &&
        stockIdentity(row) === identity
      )
        total += row.quantity;
    }
    if (body.next === null) return total;
    if (!Number.isSafeInteger(body.next) || body.next <= offset) return null;
    offset = body.next;
  }
  return null;
}

/** Availability is informational. Selection and posting still validate the actual stock rows. */
export function useTransferSourceAvailability(entity: string, location: string, groups: {
  key: string; serialized: boolean; rows: {stock: Stock}[];
}[]) {
  const requests = JSON.stringify(groups.flatMap(group => {
    const first = group.rows[0]?.stock;
    if (!group.serialized || !first || !group.rows.every(row =>
      row.stock.status === "in_stock" && stockIdentity(row.stock) === stockIdentity(first))) return [];
    return [[group.key, first.product_id, stockIdentity(first)]];
  }));
  const scope = JSON.stringify([entity, location, requests]);
  const [result, setResult] = useState<{scope:string; balances: Record<string, number>}>({scope:"", balances:{}});
  useEffect(() => {
    if (!location || requests === "[]") return;
    const controller = new AbortController();
    async function load() {
      const balances: Record<string, number> = {};
      for (const [key, product, identity] of JSON.parse(requests) as string[][]) {
        const count = await available(entity, location, product, identity, controller.signal);
        if (controller.signal.aborted) return;
        if (count !== null) balances[key] = count;
      }
      setResult({scope, balances});
    }
    void load().catch(() => { /* Exact barcode selection stays available without a count. */ });
    return () => controller.abort();
  }, [entity, location, requests, scope]);
  return result.scope === scope ? result.balances : {};
}

/** What the transfer will do to stock at both places, in one line above the button. */
export function useTransferMovement({
  entity,
  from,
  to,
  fromName,
  toName,
  immediate,
  sample,
  amount,
  unit,
  quantities,
}: {
  entity: string;
  from: string;
  to: string;
  fromName: string;
  toName: string;
  immediate: boolean;
  sample?: Stock;
  amount: number;
  unit?: string;
  quantities: string;
}) {
  const identity = sample?.status === "in_stock" ? stockIdentity(sample) : "";
  const product = sample?.product_id;
  const [balance, setBalance] = useState<{
    from: number | null;
    to: number | null;
  } | null>(null);
  useEffect(() => {
    setBalance(null);
    if (!identity || !product) return;
    const controller = new AbortController();
    void Promise.all([
      available(entity, from, product, identity, controller.signal),
      immediate
        ? available(entity, to, product, identity, controller.signal)
        : null,
    ])
      .then(([origin, destination]) => {
        if (!controller.signal.aborted)
          setBalance({ from: origin, to: destination });
      })
      .catch(() => {
        /* Keep the known movement delta if location balances cannot be read. */
      });
    return () => controller.abort();
  }, [entity, from, to, product, identity, immediate]);
  if (!quantities) return "";
  const step = (previous: number, delta: number, withUnit: boolean) =>
    `${previous.toLocaleString("en-IN")} → ${Number((previous + delta).toFixed(3)).toLocaleString("en-IN")}${withUnit ? ` ${unit}` : ""}`;
  const known = balance?.from != null && balance.from >= amount;
  if (!immediate) return known ? `${fromName} ${step(balance!.from!, -amount, true)} · ${quantities} on the way` : `${quantities} from ${fromName} · on the way to ${toName}`;
  return known && balance?.to != null
    ? `${fromName} ${step(balance.from!, -amount, unit !== "pcs")} · ${toName} ${step(balance.to, amount, unit !== "pcs")}`
    : `${quantities} from ${fromName} to ${toName}`;
}
