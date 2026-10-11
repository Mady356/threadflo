"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as T from "@/lib/os-types";
import { useAuth } from "@/lib/auth";
import { readCache, writeCache } from "@/lib/client-cache";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { isDemoClient } from "@/lib/operational/hydrate";
import type { SupplierSlice } from "@/lib/server/purchase-source";
import { mapPurchaseItems } from "./purchase-matching";
import type { PurchaseSource } from "./purchase-source";

const SUPPLIER_TYPES = ["supplier", "manufacturer"];
const MODE_KEY = "threadflo:purchase-source";

/**
 * Whether Purchase Entry reads through the bounded server source. A per-device
 * override ("server" or "store") wins over the build default, so the switch can
 * be tried on one device and reverted instantly without a deploy.
 */
export function serverPurchaseSourceEnabled() {
  try {
    const local = typeof window === "undefined" ? null : window.localStorage.getItem(MODE_KEY);
    if (local === "server" || local === "store") return local === "server";
  } catch {
    // Storage unavailable: use the build default.
  }
  return process.env.NEXT_PUBLIC_PURCHASE_SOURCE === "server";
}

async function getJSON<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(body.error || "Purchase data unavailable");
  return body as T;
}

/** Purchase Entry data from the workspace bootstrap and /api/purchase-invoices/source. */
export function useServerPurchaseSource(enabled: boolean): PurchaseSource {
  const auth = useAuth(), bootstrap = useWorkspaceBootstrap();
  const data = bootstrap.data;
  const entity = data?.activeEntityId || "";
  const scope = `${data?.business.id || ""}:${data?.user.id || ""}:${entity}`;
  const [suppliers, setSuppliers] = useState<T.ExternalParty[] | null>(null);
  const [codes, setCodes] = useState<(string | null)[]>([]);
  const [supplierError, setSupplierError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [, setVersion] = useState(0);
  const slices = useRef(new Map<string, SupplierSlice>());
  const pending = useRef(new Map<string, Promise<void>>());

  useEffect(() => {
    if (!enabled || !entity) return;
    let live = true;
    const key = `purchase-suppliers:${scope}`;
    const cached = readCache<{ suppliers: T.ExternalParty[]; codes: (string | null)[] }>(key);
    if (cached) { setSuppliers(cached.suppliers); setCodes(cached.codes); }
    setSupplierError("");
    void getJSON<{ suppliers: T.ExternalParty[]; codes: (string | null)[] }>(`/api/purchase-invoices/source?view=suppliers&entity=${encodeURIComponent(entity)}`)
      .then((body) => {
        if (!live) return;
        writeCache(key, { suppliers: body.suppliers, codes: body.codes });
        setSuppliers(body.suppliers);
        setCodes(body.codes);
      })
      .catch((e) => { if (live && !cached) setSupplierError(e instanceof Error ? e.message : "Suppliers unavailable"); });
    return () => { live = false; };
  }, [enabled, entity, scope, attempt]);

  const prepareSupplier = useCallback((supplierId: string, forEntity: string) => {
    if (!supplierId || slices.current.has(supplierId)) return Promise.resolve();
    const running = pending.current.get(supplierId);
    if (running) return running;
    const job = getJSON<{ slice: SupplierSlice }>(`/api/purchase-invoices/source?entity=${encodeURIComponent(forEntity || entity)}&supplier=${encodeURIComponent(supplierId)}`)
      .then((body) => {
        slices.current.set(supplierId, body.slice);
        setVersion((v) => v + 1);
      })
      .finally(() => pending.current.delete(supplierId));
    pending.current.set(supplierId, job);
    return job;
  }, [entity]);

  return useMemo<PurchaseSource>(() => createServerPurchaseSource({
    data,
    suppliers,
    codes,
    slices: slices.current,
    prepareSupplier,
    loadError: bootstrap.error || supplierError,
    retry: () => { bootstrap.retry(); setAttempt((n) => n + 1); },
    setActiveEntityId: bootstrap.setActiveEntityId,
    userId: auth.user?.id || "",
    userName: auth.user?.name || auth.user?.email || "Staff",
    afterCommit: () => {
      slices.current.clear();
      setAttempt((n) => n + 1);
    },
  }),
  // Slices are read through the ref; setVersion re-renders when one arrives.
  [data, suppliers, codes, bootstrap, supplierError, auth.user, prepareSupplier]);
}

type Bootstrap = NonNullable<ReturnType<typeof useWorkspaceBootstrap>["data"]>;

/**
 * The server-backed PurchaseSource over already-loaded state: workspace
 * bootstrap, the supplier list and business codes, and supplier slices (loaded
 * by `prepareSupplier`). Pure, so tests can build it from server slices directly.
 */
export function createServerPurchaseSource(state: {
  data: Bootstrap | null;
  suppliers: T.ExternalParty[] | null;
  codes: (string | null)[];
  slices: Map<string, SupplierSlice>;
  prepareSupplier: (supplierId: string, entity: string) => Promise<void>;
  loadError: string;
  retry: () => void;
  setActiveEntityId: (id: string) => void;
  userId: string;
  userName: string;
  afterCommit: () => void;
}): PurchaseSource {
  const { data, slices } = state;
  const parties = state.suppliers || [];
  const allMasters = () => Array.from(slices.values()).flatMap((slice) => slice.itemMasters);
  const lineFor = (productId: string) => {
    for (const slice of Array.from(slices.values())) if (slice.lines[productId]) return slice.lines[productId];
    return undefined;
  };
  return {
    ready: Boolean(data && state.suppliers),
    branchesLoaded: Boolean(data),
    loadError: state.loadError,
    retry: state.retry,
    businessId: data?.business.id || "",
    userId: data?.user.id || state.userId,
    userName: state.userName,
    isSyntheticDemo: isDemoClient(),
    activeEntityId: data?.activeEntityId || "",
    setActiveEntityId: state.setActiveEntityId,
    entities: (data?.entities || []) as unknown as T.CompanyEntity[],
    locations: (data?.locations || []) as unknown as T.InventoryLocation[],
    locationName: (id) => {
      const l = data?.locations.find((row) => row.id === id);
      return l ? `${data?.entities.find((e) => e.id === l.company_entity_id)?.name || data?.business.name} · ${l.name}` : "Choose location";
    },
    supplier: (id) => parties.find((p) => p.id === id),
    supplierOptions: () => parties.filter((p) => SUPPLIER_TYPES.includes(p.party_type)),
    suppliersByGstin: async (gstin) =>
      parties.filter((p) => SUPPLIER_TYPES.includes(p.party_type) && p.gstin?.trim().toUpperCase() === gstin.trim().toUpperCase()),
    suppliersByName: async (name) =>
      parties.filter((p) => SUPPLIER_TYPES.includes(p.party_type)).filter((p) => {
        const n = p.name.toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "");
        return n && (n.includes(name) || name.includes(n));
      }),
    prepareSupplier: state.prepareSupplier,
    supplierProducts: (supplierId, forEntity) => {
      const slice = slices.get(supplierId);
      if (!slice) return [];
      return slice.products.filter((product) => product.current_entity_id === forEntity
        && (product.supplier_id === supplierId || slice.itemMasters.find((item) => item.id === product.item_master_id)?.supplier_id === supplierId));
    },
    purchaseLine: (product) => {
      const template = lineFor(product.id);
      if (!template) throw Error("Load this product's supplier before adding it.");
      return { ...template, id: crypto.randomUUID() };
    },
    itemMasterFabric: (id) => allMasters().find((item) => item.id === id)?.fabric || undefined,
    mapItems: (doc) => {
      // Callers prepare the document's supplier first; without it there is nothing to map yet.
      const slice = slices.get(String(doc.h.party || ""));
      if (doc.h.party && !slice) return;
      mapPurchaseItems(doc, { parties, products: slice?.products || [], itemMasters: slice?.itemMasters || [] }, slice?.codes || state.codes);
    },
    afterCommit: state.afterCommit,
  };
}
