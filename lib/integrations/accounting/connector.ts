import type {
  AccountingCustomerPayload,
  AccountingItemPayload,
  AccountingOrganization,
  AccountingPurchasePayload,
  AccountingPurchaseReturnPayload,
  AccountingSalesInvoicePayload,
  AccountingSalesReturnPayload,
  AccountingSupplierPayload,
  ConnectionTestResult,
  RemoteChangeResult,
  SyncResult,
} from "./types";

/**
 * Provider-independent accounting connector.
 * Business logic talks to AccountingService, which uses this interface.
 */
export interface AccountingConnector {
  readonly provider: string;

  testConnection(): Promise<ConnectionTestResult>;

  listOrganizations?(): Promise<AccountingOrganization[]>;

  syncCustomer(customer: AccountingCustomerPayload): Promise<SyncResult>;
  syncSupplier(supplier: AccountingSupplierPayload): Promise<SyncResult>;
  syncItem(item: AccountingItemPayload): Promise<SyncResult>;

  syncSalesInvoice(invoice: AccountingSalesInvoicePayload): Promise<SyncResult>;
  syncPurchaseEntry(purchase: AccountingPurchasePayload): Promise<SyncResult>;

  syncSalesReturn(ret: AccountingSalesReturnPayload): Promise<SyncResult>;
  syncPurchaseReturn(ret: AccountingPurchaseReturnPayload): Promise<SyncResult>;

  fetchRemoteChanges?(cursor?: string): Promise<RemoteChangeResult>;

  disconnect(): Promise<void>;
}
