import type * as T from "@/lib/os-types";
import { locationName as storeLocationName } from "./branch";
import { productLine, type Store } from "./data";
import { mapPurchaseItems } from "./purchase-matching";
import type { VoucherDocument, VoucherLine } from "./voucher-config";

/**
 * Everything Purchase Entry reads about the business, behind one interface.
 *
 * Synchronous members answer from data already loaded. Asynchronous members
 * load what a step needs first (for example a supplier's catalogue before
 * matching invoice lines). The store adapter below has everything loaded and
 * preserves the original behaviour exactly; a bounded server-backed source can
 * implement the same contract without the whole-business snapshot.
 */
export interface PurchaseSource {
  /** Branch and identity data are available. */
  ready: boolean;
  branchesLoaded: boolean;
  loadError: string;
  retry(): void;

  /** Business group ID; part of draft and photo keys, so it must stay stable. */
  businessId: string;
  userId: string;
  userName: string;
  isSyntheticDemo: boolean;

  activeEntityId: string;
  setActiveEntityId(id: string): void;
  entities: T.CompanyEntity[];
  locations: T.InventoryLocation[];
  locationName(id: string): string;

  /** A supplier already known to this source (the draft's, a match or a pick). */
  supplier(id: string): T.ExternalParty | undefined;
  /** Choices for the saved-supplier selector. */
  supplierOptions(): T.ExternalParty[];
  suppliersByGstin(gstin: string): Promise<T.ExternalParty[]>;
  /** Suppliers whose normalised name contains, or is contained in, `normalizedName`. */
  suppliersByName(normalizedName: string): Promise<T.ExternalParty[]>;

  /** Loads what matching needs for this supplier at this branch. */
  prepareSupplier(supplierId: string, entity: string): Promise<void>;
  /** Products this supplier supplies at the branch (after prepareSupplier). */
  supplierProducts(supplierId: string, entity: string): T.Product[];
  /** A new purchase line for a loaded product. */
  purchaseLine(product: T.Product): VoucherLine;
  itemMasterFabric(itemMasterId?: string | null): string | undefined;
  /** Assigns products/Item Masters and codes to lines by exact supplier code. */
  mapItems(doc: VoucherDocument): void;

  /** A purchase was received or posted. */
  afterCommit(): void;
}

const supplierTypes = ["supplier", "manufacturer"];
const normalizeName = (name: string) => name.toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "");

/** The original behaviour: answers from the operational store. */
export function storePurchaseSource(s: Store): PurchaseSource {
  return {
    ready: s.operationalHydrated,
    branchesLoaded: s.purchaseBranchesLoaded,
    loadError: s.operationalLoadError,
    retry: s.retryOperationalLoad,
    businessId: s.businessGroup.id,
    userId: s.activeUser.id,
    userName: s.activeUser.name,
    isSyntheticDemo: s.isSyntheticDemo,
    activeEntityId: s.activeEntityId,
    setActiveEntityId: s.setActiveEntityId,
    entities: s.companyEntities,
    locations: s.locations,
    locationName: (id) => storeLocationName(s, id),
    supplier: (id) => s.parties.find((p) => p.id === id),
    supplierOptions: () => s.parties.filter((p) => supplierTypes.includes(p.party_type)),
    suppliersByGstin: async (gstin) =>
      s.parties.filter((p) => supplierTypes.includes(p.party_type) && p.gstin?.trim().toUpperCase() === gstin.trim().toUpperCase()),
    suppliersByName: async (name) =>
      s.parties.filter((p) => supplierTypes.includes(p.party_type)).filter((p) => {
        const n = normalizeName(p.name);
        return n && (n.includes(name) || name.includes(n));
      }),
    prepareSupplier: async () => undefined,
    supplierProducts: (supplierId, entity) =>
      s.products.filter((product) => product.current_entity_id === entity
        && (product.supplier_id === supplierId || s.itemMasters.find((item) => item.id === product.item_master_id)?.supplier_id === supplierId)),
    purchaseLine: (product) => productLine(s, product, "pe"),
    itemMasterFabric: (id) => s.itemMasters.find((item) => item.id === id)?.fabric || undefined,
    mapItems: (doc) => mapPurchaseItems(doc, s),
    afterCommit: () => s.retryOperationalLoad(),
  };
}

export { normalizeName as normalizeSupplierName };
