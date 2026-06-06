import { selectRows } from "@/services/db";

const contains = (row: unknown, query: string) => JSON.stringify(row).toLowerCase().includes(query.toLowerCase());

export async function searchProducts(query: string) {
  const rows = await selectRows("products");
  return rows.filter((row) => contains(row, query));
}

export async function searchExternalParties(query: string) {
  const rows = await selectRows("external_parties");
  return rows.filter((row) => contains(row, query));
}

export async function globalSearch(query: string) {
  const [products, parties, legacy, threads] = await Promise.all([
    searchProducts(query),
    searchExternalParties(query),
    selectRows("legacy_erp_records"),
    selectRows("context_threads"),
  ]);
  return {
    products,
    external_parties: parties,
    legacy_records: legacy.filter((row) => contains(row, query)),
    context_threads: threads.filter((row) => contains(row, query)),
  };
}

export const searchService = { searchProducts, searchExternalParties, globalSearch };
