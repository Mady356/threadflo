import type * as T from "@/lib/os-types";
import { buildItemMastersFromRecords, linkProductsToItemMasters, linkPurchaseLinesToItemMasters } from "@/lib/item-master";

/**
 * The catalogue view the browser builds from an operational snapshot: Item
 * Masters (stored or derived from purchase history), products linked to them
 * and purchase lines linked to both. Shared by the operational store and the
 * server so both see identical products, masters and line links.
 */
export function deriveCatalogue(input: {
  businessId: string;
  products: T.Product[];
  itemMasters?: T.ItemMaster[];
  purchases?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  inventoryUnits?: T.InventoryUnit[];
  parties?: T.ExternalParty[];
}) {
  const masters = input.itemMasters?.length
    ? input.itemMasters
    : buildItemMastersFromRecords({
        businessId: input.businessId,
        existing: [],
        products: input.products,
        purchases: input.purchases || [],
        purchaseLines: input.purchaseLines || [],
        inventoryUnits: input.inventoryUnits || [],
        parties: input.parties || [],
      });
  const products = linkProductsToItemMasters(input.products, masters);
  const purchaseLines = input.purchaseLines
    ? linkPurchaseLinesToItemMasters(input.purchaseLines, input.purchases || [], products, masters)
    : undefined;
  return { itemMasters: masters, products, purchaseLines };
}

type StepInput = {
  businessId: string;
  itemMasters: T.ItemMaster[];
  products: T.Product[];
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  inventoryUnits: T.InventoryUnit[];
  parties: T.ExternalParty[];
};

/** One reconciliation pass, as the operational store runs it after any record change. */
export function catalogueStep(input: StepInput) {
  const itemMasters = buildItemMastersFromRecords({
    businessId: input.businessId,
    existing: input.itemMasters,
    products: input.products,
    purchases: input.purchases,
    purchaseLines: input.purchaseLines,
    inventoryUnits: input.inventoryUnits,
    parties: input.parties,
  });
  const products = linkProductsToItemMasters(input.products, itemMasters);
  const purchaseLines = linkPurchaseLinesToItemMasters(input.purchaseLines, input.purchases, products, itemMasters);
  return { itemMasters, products, purchaseLines };
}

/**
 * The state the operational store settles on after hydrating a snapshot: the
 * initial derivation, then reconciliation passes until nothing changes.
 */
export function settleCatalogue(input: Omit<StepInput, "itemMasters"> & { itemMasters?: T.ItemMaster[] }, maxRounds = 10) {
  const first = deriveCatalogue(input);
  let state = { itemMasters: first.itemMasters, products: first.products, purchaseLines: first.purchaseLines || input.purchaseLines };
  for (let round = 0; round < maxRounds; round++) {
    const next = catalogueStep({ ...input, ...state });
    const same = JSON.stringify(next.itemMasters) === JSON.stringify(state.itemMasters)
      && JSON.stringify(next.products) === JSON.stringify(state.products)
      && JSON.stringify(next.purchaseLines) === JSON.stringify(state.purchaseLines);
    if (same) break;
    // The store keeps unchanged collections as they were; JSON-equal values are interchangeable.
    state = {
      itemMasters: JSON.stringify(next.itemMasters) === JSON.stringify(state.itemMasters) ? state.itemMasters : next.itemMasters,
      products: JSON.stringify(next.products) === JSON.stringify(state.products) ? state.products : next.products,
      purchaseLines: JSON.stringify(next.purchaseLines) === JSON.stringify(state.purchaseLines) ? state.purchaseLines : next.purchaseLines,
    };
  }
  return state;
}
