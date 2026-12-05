/**
 * Provider-independent accounting integration types.
 * Satvaseekr owns operational truth; providers receive accounting consequences.
 */

export type AccountingProvider = "zoho_books" | "tally_prime";

export type AccountingConnectionStatus =
  | "disconnected"
  | "connected"
  | "error"
  | "reconnect_required";

export type AccountingSyncStatus =
  | "pending"
  | "processing"
  | "synced"
  | "failed"
  | "requires_review"
  | "awaiting_connection"
  | "dead_letter";

export type AccountingLocalEntityType =
  | "customer"
  | "supplier"
  | "item"
  | "sales_invoice"
  | "purchase_entry"
  | "sales_return"
  | "purchase_return";

export type AccountingRemoteEntityType =
  | "contact_customer"
  | "contact_vendor"
  | "item"
  | "invoice"
  | "bill"
  | "credit_note"
  | "purchase_return"
  | "vendor_credit";

/** Generic outbox event types — adapters translate to provider APIs. */
export type AccountingEventType =
  | "CUSTOMER_UPSERT"
  | "SUPPLIER_UPSERT"
  | "ITEM_UPSERT"
  | "SALES_INVOICE_POST"
  | "PURCHASE_BILL_POST"
  | "SALES_RETURN_POST"
  | "PURCHASE_RETURN_POST";

export type AccountingMappingKind = "tax" | "account" | "location";

export type AccountingConnection = {
  id: string;
  business_id: string;
  provider: AccountingProvider;
  status: AccountingConnectionStatus;
  provider_account_id: string | null;
  provider_organization_id: string | null;
  provider_organization_name: string | null;
  api_domain: string | null;
  accounts_server: string | null;
  data_center: string | null;
  encrypted_refresh_token: string | null;
  access_token_ciphertext: string | null;
  access_token_expires_at: string | null;
  granted_scopes: string[] | null;
  connected_by: string | null;
  connected_at: string | null;
  last_successful_sync_at: string | null;
  last_error_at: string | null;
  last_error_message: string | null;
  is_primary?: boolean;
  created_at: string;
  updated_at: string;
};

export type AccountingEntityLink = {
  id: string;
  business_id: string;
  connection_id: string;
  local_entity_type: AccountingLocalEntityType;
  local_entity_id: string;
  remote_entity_type: AccountingRemoteEntityType;
  remote_entity_id: string;
  remote_reference: string | null;
  last_synced_at: string | null;
  last_local_version: string | null;
  last_remote_version: string | null;
  sync_status: AccountingSyncStatus;
  created_at: string;
  updated_at: string;
};

export type AccountingSyncEvent = {
  id: string;
  business_id: string;
  connection_id: string | null;
  event_type: AccountingEventType;
  entity_type: AccountingLocalEntityType;
  entity_id: string;
  status: AccountingSyncStatus;
  attempt_count: number;
  next_attempt_at: string;
  payload_snapshot: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  last_error: string | null;
  remote_entity_id: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
};

export type AccountingOrganization = {
  id: string;
  name: string;
  currency_code?: string | null;
};

export type ConnectionTestResult = {
  ok: boolean;
  message: string;
  organization?: AccountingOrganization | null;
};

export type SyncResult = {
  ok: boolean;
  status: Extract<AccountingSyncStatus, "synced" | "failed" | "requires_review" | "dead_letter">;
  remoteEntityId?: string | null;
  remoteEntityType?: AccountingRemoteEntityType | null;
  message?: string;
  requiresReview?: boolean;
  uncertain?: boolean;
};

export type RemoteChangeResult = {
  changes: Array<{
    remoteEntityType: string;
    remoteEntityId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }>;
  nextCursor?: string | null;
};

export type AccountingCustomerPayload = {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
  state?: string | null;
};

export type AccountingSupplierPayload = {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  address?: string | null;
  state?: string | null;
  paymentTerms?: string | null;
};

export type AccountingItemPayload = {
  id: string;
  name: string;
  sku?: string | null;
  unit?: string | null;
  hsnSac?: string | null;
  gstRate?: number | null;
  saleRate?: number | null;
  purchaseRate?: number | null;
};

export type AccountingLinePayload = {
  itemId: string;
  description?: string | null;
  quantity: number;
  rate: number;
  discount?: number | null;
  gstRate?: number | null;
  unit?: string | null;
};

export type AccountingSalesInvoicePayload = {
  id: string;
  reference: string;
  customerId: string;
  invoiceDate: string;
  lines: AccountingLinePayload[];
  notes?: string | null;
  discountTotal?: number | null;
  locationId?: string | null;
};

export type AccountingPurchasePayload = {
  id: string;
  reference: string;
  supplierId: string;
  billDate: string;
  vendorInvoiceNumber?: string | null;
  lines: AccountingLinePayload[];
  notes?: string | null;
};

export type AccountingSalesReturnPayload = {
  id: string;
  reference: string;
  customerId: string;
  originalSalesInvoiceId?: string | null;
  returnDate: string;
  lines: AccountingLinePayload[];
  notes?: string | null;
};

export type AccountingPurchaseReturnPayload = {
  id: string;
  reference: string;
  supplierId: string;
  originalPurchaseId?: string | null;
  returnDate: string;
  lines: AccountingLinePayload[];
  reason?: string | null;
  /** True only when a financial vendor credit should be posted separately. */
  createVendorCredit?: boolean;
};

export type AccountingFieldMapping = {
  id: string;
  business_id: string;
  connection_id: string;
  mapping_kind: AccountingMappingKind;
  local_key: string;
  remote_id: string;
  remote_label: string | null;
};
