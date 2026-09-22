import type * as T from "@/lib/os-types";
import type { FieldProvenance } from "@/lib/os-foundation-types";
import type { OperationalEvent } from "@/lib/operational-events-types";

const STORE_KEY = "satvaseekr_os_local_data_v1";

export type TemporaryLocalData = {
  /** When true, workspace is the isolated synthetic demo org (never a real merchant). */
  isSyntheticDemo?: boolean;
  businessGroup?: T.BusinessGroup;
  companyEntities?: T.CompanyEntity[];
  locations?: T.InventoryLocation[];
  analyticsAsOf?: string;
  users?: T.User[];
  entityAccess?: T.EntityAccess[];
  parties?: T.ExternalParty[];
  products?: T.Product[];
  itemMasters?: T.ItemMaster[];
  productVersions?: T.ProductVersion[];
  components?: T.ProductComponent[];
  visualFingerprints?: T.ProductVisualFingerprint[];
  visualAttributes?: T.ProductVisualAttribute[];
  visualComponents?: T.ProductVisualComponent[];
  visualEmbeddings?: T.ProductVisualEmbedding[];
  visualSuggestions?: T.ProductVisualSuggestion[];
  media?: T.ProductMedia[];
  purchases?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  purchaseLineAllocations?: T.PurchaseLineItemAllocation[];
  supplierDocuments?: T.SupplierDocument[];
  inventoryUnits?: T.InventoryUnit[];
  movements?: T.InventoryMovement[];
  jobs?: T.ProductionJob[];
  qcRecords?: T.QCRecord[];
  saleEntries?: T.SaleEntry[];
  saleLines?: T.SaleLineItem[];
  salesReturns?: T.SalesReturn[];
  interactions?: T.CustomerInteraction[];
  customerPassports?: T.CustomerPassport[];
  customerPreferences?: T.CustomerPreference[];
  customerAuthIdentities?: T.CustomerAuthIdentity[];
  customerCarts?: T.CustomerCart[];
  customerCartItems?: T.CustomerCartItem[];
  discountRequests?: T.DiscountRequest[];
  orders?: T.OrderRequest[];
  boards?: T.MessageBoard[];
  boardMessages?: T.BoardMessage[];
  accounting?: T.AccountingTransaction[];
  legacy?: T.LegacyERPRecord[];
  rawEvents?: T.RawDataEvent[];
  activity?: T.ActivityLog[];
  operationalEvents?: OperationalEvent[];
  fieldProvenance?: FieldProvenance[];
  jobIssueSlips?: T.JobIssueSlip[];
  jobIssueLineItems?: T.JobIssueLineItem[];
  jobReceives?: T.JobReceive[];
  jobReceiveLines?: T.JobReceiveLine[];
  productionOutputs?: T.ProductionOutput[];
  productionOutputInputs?: T.ProductionOutputInput[];
  jobReceiveRecords?: T.JobReceiveRecord[];
  finishedGoodsTags?: T.FinishedGoodsTag[];
  printQueue?: T.PrintQueueItem[];
  generatedReports?: T.GeneratedReport[];
  alterationRequests?: T.AlterationRequest[];
  workItems?: import("@/lib/work-items").WorkItem[];
  purchaseReturns?: T.PurchaseReturn[];
  debitCreditNotes?: T.DebitCreditNote[];
  personProfiles?: T.PersonProfile[];
  personDocuments?: T.PersonDocument[];
  personCapabilities?: T.PersonCapability[];
  personAssignments?: T.PersonAssignment[];
  personPerformanceSnapshots?: T.PersonPerformanceSnapshot[];
  activeUserId?: string;
  activeEntityId?: string;
};

export function loadTemporaryLocalData(): TemporaryLocalData | null {
  if (typeof window === "undefined") return null;
  const stored = window.localStorage.getItem(STORE_KEY);
  if (!stored) return null;
  try {
    return JSON.parse(stored) as TemporaryLocalData;
  } catch {
    window.localStorage.removeItem(STORE_KEY);
    return null;
  }
}

export function saveTemporaryLocalData(data: TemporaryLocalData) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORE_KEY, JSON.stringify(data));
}

export function clearTemporaryLocalData() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(STORE_KEY);
}
