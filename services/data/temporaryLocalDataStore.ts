import type * as T from "@/lib/os-types";

const STORE_KEY = "satvaseekr_os_local_data_v1";

export type TemporaryLocalData = {
  users?: T.User[];
  entityAccess?: T.EntityAccess[];
  parties?: T.ExternalParty[];
  products?: T.Product[];
  productVersions?: T.ProductVersion[];
  components?: T.ProductComponent[];
  media?: T.ProductMedia[];
  purchases?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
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
  discountRequests?: T.DiscountRequest[];
  orders?: T.OrderRequest[];
  boards?: T.MessageBoard[];
  boardMessages?: T.BoardMessage[];
  accounting?: T.AccountingTransaction[];
  legacy?: T.LegacyERPRecord[];
  rawEvents?: T.RawDataEvent[];
  activity?: T.ActivityLog[];
  jobIssueSlips?: T.JobIssueSlip[];
  jobReceiveRecords?: T.JobReceiveRecord[];
  finishedGoodsTags?: T.FinishedGoodsTag[];
  printQueue?: T.PrintQueueItem[];
  alterationRequests?: T.AlterationRequest[];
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
