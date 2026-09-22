export type OwnerDomain = "inventory" | "sales" | "production" | "customers" | "suppliers";

export type OwnerInsightSeverity = "info" | "attention" | "important";

export type RecommendedActionMode =
  | "open_worker_form"
  | "open_record"
  | "create_owner_task"
  | "future_action";

export type RecommendedAction = {
  id: string;
  type: string;
  label: string;
  description?: string;
  entityIds?: string[];
  actionMode: RecommendedActionMode;
  /** When true, action can navigate/execute. When false, show as coming soon. */
  supported: boolean;
  href?: string;
  formKey?: string;
};

export type OwnerInsight = {
  id: string;
  businessId: string;
  domain: OwnerDomain;
  type: string;
  title: string;
  summary: string;
  severity: OwnerInsightSeverity;
  metric?: {
    value: number;
    unit?: string;
    formatted: string;
  };
  comparison?: {
    value: number;
    direction: "up" | "down";
    period: string;
    formatted?: string;
  };
  supportingEntityIds?: string[];
  explanationAvailable: boolean;
  recommendedActions?: RecommendedAction[];
  generatedAt: string;
  /** Deep-link into Owner Workspace */
  href?: string;
};

export type OwnerDecisionResponse = "accepted" | "modified" | "rejected" | "deferred";

export type OwnerDecision = {
  id: string;
  business_id: string;
  insight_id: string | null;
  recommendation_type: string;
  recommendation_payload: Record<string, unknown> | null;
  owner_response: OwnerDecisionResponse;
  owner_reason: string | null;
  final_action: string | null;
  created_at: string;
  resolved_at: string | null;
  outcome_tracking_status: "pending" | "tracking" | "completed" | "none";
};

export type InventoryAgeingBucket = 30 | 60 | 90 | 120;

export type AgeingProductRow = {
  productId: string;
  itemMasterId: string | null;
  title: string;
  code: string;
  category: string;
  supplierId: string | null;
  supplierName: string;
  quantity: number;
  unit: string;
  value: number;
  daysAged: number;
  locationId: string | null;
  colour: string | null;
  fabric: string | null;
  lastMovementAt: string | null;
};

export type NamedShare = {
  id: string;
  name: string;
  value: number;
  percentage: number;
  count?: number;
};

export type InventorySummary = {
  totalValue: number;
  totalUnits: number;
  productCount: number;
  fastShare: number;
  moderateShare: number;
  slowShare: number;
  byCategory: NamedShare[];
  generatedAt: string;
};

export type InventoryAgeingSummary = {
  days: InventoryAgeingBucket;
  totalValue: number;
  productCount: number;
  pieceCount: number;
  byCategory: NamedShare[];
  bySupplier: NamedShare[];
  byColour: NamedShare[];
  products: AgeingProductRow[];
  generatedAt: string;
};

export type SalesOwnerSummary = {
  todayTotal: number;
  monthTotal: number;
  averageTicket: number;
  itemsSold: number;
  byCategory: NamedShare[];
  topProducts: Array<{ productId: string; title: string; quantity: number; value: number }>;
  generatedAt: string;
};

export type ProductionOwnerSummary = {
  openJobs: number;
  overdueJobs: number;
  itemsOutside: number;
  dueThisWeek: number;
  byParty: NamedShare[];
  generatedAt: string;
};

export type CustomerOwnerSummary = {
  totalCustomers: number;
  recentCustomers: number;
  topByValue: Array<{ id: string; name: string; value: number }>;
  generatedAt: string;
};

export type SupplierOwnerSummary = {
  totalSuppliers: number;
  purchaseValueBySupplier: NamedShare[];
  ageingBySupplier: NamedShare[];
  generatedAt: string;
};

export type BusinessTodayMetrics = {
  salesTotal: number;
  salesDeltaPct: number | null;
  inventoryValue: number;
  ageingSharePct: number;
  openJobs: number;
  overdueJobs: number;
};

export type InsightExplanation = {
  insightId: string;
  question: string;
  analysis: string;
  keyReasons: string[];
  caveats: string[];
  supporting: {
    byCategory: NamedShare[];
    bySupplier: NamedShare[];
    byColour: NamedShare[];
  };
};
