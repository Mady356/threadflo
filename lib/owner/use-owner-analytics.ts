"use client";

import { useMemo } from "react";
import {
  getBusinessToday,
  getCustomerSummary,
  getInventoryAgeing,
  getInventorySummary,
  getProductionSummary,
  getSalesSummary,
  getSupplierSummary,
  type OwnerAnalyticsInput,
} from "@/lib/owner/analytics";
import { mergeOwnerDemoOverlay, isUsingOwnerDemoOverlay } from "@/lib/owner/demo-seed";
import { buildInsightExplanation } from "@/lib/owner/explain";
import { buildOwnerInsights } from "@/lib/owner/insights";
import { useOSStore } from "@/lib/os-store";
import type { InventoryAgeingBucket } from "@/lib/owner/types";

export function useOwnerAnalyticsInput(): OwnerAnalyticsInput {
  const store = useOSStore();
  return useMemo(() => {
    const base: OwnerAnalyticsInput = {
      businessId: store.businessGroup.id,
      products: store.products,
      inventoryUnits: store.inventoryUnits,
      movements: store.movements,
      itemMasters: store.itemMasters,
      parties: store.parties,
      saleEntries: store.saleEntries,
      saleLines: store.saleLines,
      purchases: store.purchases,
      purchaseLines: store.purchaseLines,
      purchaseLineAllocations: store.purchaseLineAllocations,
      jobs: store.jobs,
      jobIssueSlips: store.jobIssueSlips,
      customerPassports: store.customerPassports,
      media: store.media,
    };
    return mergeOwnerDemoOverlay(base);
  }, [
    store.businessGroup.id,
    store.products,
    store.inventoryUnits,
    store.movements,
    store.itemMasters,
    store.parties,
    store.saleEntries,
    store.saleLines,
    store.purchases,
    store.purchaseLines,
    store.purchaseLineAllocations,
    store.jobs,
    store.jobIssueSlips,
    store.customerPassports,
    store.media,
  ]);
}

export function useOwnerAnalytics(days: InventoryAgeingBucket = 90) {
  const input = useOwnerAnalyticsInput();
  return useMemo(() => {
    const insights = buildOwnerInsights(input);
    const inventory = getInventorySummary(input);
    const ageing = getInventoryAgeing(input, days);
    const sales = getSalesSummary(input);
    const production = getProductionSummary(input);
    const customers = getCustomerSummary(input);
    const suppliers = getSupplierSummary(input);
    const businessToday = getBusinessToday(input);
    return {
      input,
      insights,
      inventory,
      ageing,
      sales,
      production,
      customers,
      suppliers,
      businessToday,
      demoOverlay: isUsingOwnerDemoOverlay(),
      generatedAt: inventory.generatedAt,
    };
  }, [input, days]);
}

export function useOwnerInsightExplanation(insightId: string) {
  const input = useOwnerAnalyticsInput();
  return useMemo(() => buildInsightExplanation(input, insightId), [input, insightId]);
}
