/**
 * The contract every ERP / accounting connector implements.
 *
 * The rest of Threadflo talks to ErpService (lib/bridge/erp/service.ts), never
 * to a provider. Connectors do not perform I/O themselves: each operation
 * returns a plan — an AgentInstruction plus how to interpret the reply. Plans
 * for local systems (TallyPrime, Success on the LAN, file drops) are queued as
 * sync_jobs and executed by the Bridge agent on the right computer; the agent
 * reports the raw result and the same connector's interpret() turns it into a
 * business outcome. This keeps business mapping in the cloud and the agent thin.
 */

import type { AgentInstruction, AgentInstructionResult, ErpConnectionMode, SyncCategory, SyncDirection } from "../types";

export type ErpOperation =
  | "connect"
  | "health_check"
  | "get_shop_data"
  | "get_items"
  | "get_customers"
  | "get_suppliers"
  | "get_ledgers"
  | "get_inventory"
  | "create_sale"
  | "get_sale"
  | "create_purchase"
  | "get_purchase"
  | "create_return"
  | "create_settlement"
  | "get_voucher"
  | "get_payments"
  | "get_receivables"
  | "get_payables";

export type ErpCapabilities = {
  supportsSales: boolean;
  supportsPurchases: boolean;
  supportsReturns: boolean;
  supportsInventory: boolean;
  supportsMasters: boolean;
  supportsPayments: boolean;
  supportsWebhooks: boolean;
  requiresBridge: boolean;
};

export const NO_CAPABILITIES: ErpCapabilities = {
  supportsSales: false,
  supportsPurchases: false,
  supportsReturns: false,
  supportsInventory: false,
  supportsMasters: false,
  supportsPayments: false,
  supportsWebhooks: false,
  requiresBridge: true,
};

/** What a connector wants done. `T` documents the interpreted result type. */
export type ConnectorPlan<T = unknown> = {
  operation: ErpOperation;
  category: SyncCategory;
  direction: SyncDirection;
  /** Re-running cannot create a duplicate in the ERP. */
  idempotent: boolean;
  title: string;
  instruction: AgentInstruction;
  /** Phantom marker so callers keep the result type. */
  readonly __result?: T;
};

export type InterpretedResult = {
  ok: boolean;
  /** Short business summary, e.g. "Voucher 23982 created". */
  summary: string;
  /** Machine-readable error code mapped to a friendly message by messages.ts. */
  code?: string;
  /** Provider message, shown only under diagnostics. */
  detail?: string;
  /** Safe to retry automatically (the ERP did not receive the request). */
  retryable?: boolean;
  data?: Record<string, unknown>;
  /** Fields to remember on the connection (company name, version …). */
  connectionFacts?: Record<string, string>;
};

// ---------------------------------------------------------------------------
// Canonical payloads Threadflo hands to any connector
// ---------------------------------------------------------------------------

export type ErpParty = { name: string; gstin?: string | null; stateCode?: string | null; ledgerName?: string | null };

export type ErpLine = {
  itemName: string;
  sku?: string | null;
  hsn?: string | null;
  quantity: number;
  unit: string;
  rate: number;
  discountPercent?: number;
  taxable: number;
  gstPercent: number;
  godown?: string | null;
  gstTaxability?: string;
};

export type ErpVoucher = {
  /** Threadflo record id. Used for idempotency and as the ERP's remote id. */
  localId: string;
  number: string;
  /** ISO date (yyyy-mm-dd). */
  date: string;
  party: ErpParty;
  lines: ErpLine[];
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  /** Signed invoice-level taxable charges/discount, posted to the configured item ledger. */
  charges?: number;
  total: number;
  gstRegistration?: { sellerGstin: string; placeOfSupply: string; interstate: boolean };
  /** A reviewed source credit retains the original booked tax basis. */
  preserveSourceTax?: boolean;
  reference?: string | null;
  narration?: string | null;
  /** For returns: the original voucher number. */
  againstNumber?: string | null;
};

export type TallyVoucherType = "Sales" | "Purchase" | "Credit Note" | "Debit Note" | "Receipt" | "Payment" | "Journal";
export type ErpSettlement = { localId: string; number: string; date: string; kind: "Receipt" | "Payment"; partyLedger: string; paymentLedger: string; billReference: string; amount: number;
  allocations?: { billReference: string; amount: number }[] };

export type ErpReturn = ErpVoucher & { kind: "sales_return" | "purchase_return" };
/** Signed supplier-liability change. No item/quantity fields: never moves stock. */
export type ErpAdjustment = {
  localId: string; number: string; date: string; party: ErpParty;
  againstNumber: string; delta: number; base: number; cgst: number;
  sgst: number; igst: number; roundOff: number; narration: string;
};

export type ErpMappings = Partial<Record<
  "sales_ledger" | "purchase_ledger" | "payment_ledger" | "gst_ledger" | "customer_account" | "supplier_account" | "inventory_location",
  Record<string, string>
>>;

export type ConnectorConfig = {
  mode: ErpConnectionMode;
  config: Record<string, string | number | boolean | null>;
  mappings: ErpMappings;
  /** Decrypted credentials, only present server-side when needed. */
  secret?: Record<string, string> | null;
};

export class ErpCapabilityError extends Error {
  readonly code = "not_supported";
  constructor(readonly provider: string, readonly operation: ErpOperation) {
    super(`${provider} does not support ${operation} yet.`);
  }
}

export interface ThreadfloERPConnector {
  readonly provider: string;
  readonly capabilities: ErpCapabilities;

  connect(): ConnectorPlan<{ company?: string }>;
  /** Local cleanup when a connection is removed. The ERP itself is never touched. */
  disconnect(): void;
  healthCheck(): ConnectorPlan<{ company?: string }>;

  getItems(): ConnectorPlan<{ items: { name: string; unit?: string }[] }>;
  getCustomers(): ConnectorPlan<{ parties: string[] }>;
  getSuppliers(): ConnectorPlan<{ parties: string[] }>;
  getLedgers(): ConnectorPlan<{ ledgers: { name: string; parent?: string }[] }>;
  getInventory(): ConnectorPlan<{ items: { name: string; closing?: string }[] }>;

  createSale(sale: ErpVoucher): ConnectorPlan<{ remoteId?: string }>;
  getSale(number: string): ConnectorPlan<unknown>;
  createPurchase(purchase: ErpVoucher): ConnectorPlan<{ remoteId?: string }>;
  getPurchase(number: string): ConnectorPlan<unknown>;
  createReturn(ret: ErpReturn): ConnectorPlan<{ remoteId?: string }>;
  createAdjustment(adjustment: ErpAdjustment): ConnectorPlan<{ remoteId?: string }>;

  getVoucher(localId: string, kind: TallyVoucherType): ConnectorPlan<unknown>;
  createSettlement(payment: ErpSettlement): ConnectorPlan<{ remoteId?: string }>;
  getPayments(): ConnectorPlan<unknown>;
  getReceivables(): ConnectorPlan<unknown>;
  getPayables(): ConnectorPlan<unknown>;

  /** Plans "Sync now" runs for this connector. */
  sync(): ConnectorPlan[];

  /** Turn the agent's raw result for `operation` into a business outcome. */
  interpret(operation: ErpOperation, result: AgentInstructionResult): InterpretedResult;
}

/**
 * Base class: everything is unsupported until a connector overrides it. This
 * is how unknown integrations stay honest — they fail loudly with
 * ErpCapabilityError instead of pretending to work.
 */
export abstract class BaseConnector implements ThreadfloERPConnector {
  abstract readonly provider: string;
  abstract readonly capabilities: ErpCapabilities;

  constructor(protected readonly settings: ConnectorConfig) {}

  protected unsupported(operation: ErpOperation): never {
    throw new ErpCapabilityError(this.provider, operation);
  }

  connect(): ConnectorPlan<{ company?: string }> {
    return { ...this.healthCheck(), operation: "connect" };
  }
  disconnect(): void {}
  healthCheck(): ConnectorPlan<{ company?: string }> { return this.unsupported("health_check"); }
  getItems(): ConnectorPlan<{ items: { name: string; unit?: string }[] }> { return this.unsupported("get_items"); }
  getCustomers(): ConnectorPlan<{ parties: string[] }> { return this.unsupported("get_customers"); }
  getSuppliers(): ConnectorPlan<{ parties: string[] }> { return this.unsupported("get_suppliers"); }
  getLedgers(): ConnectorPlan<{ ledgers: { name: string; parent?: string }[] }> { return this.unsupported("get_ledgers"); }
  getInventory(): ConnectorPlan<{ items: { name: string; closing?: string }[] }> { return this.unsupported("get_inventory"); }
  createSale(_sale: ErpVoucher): ConnectorPlan<{ remoteId?: string }> { return this.unsupported("create_sale"); }
  getSale(_number: string): ConnectorPlan<unknown> { return this.unsupported("get_sale"); }
  createPurchase(_purchase: ErpVoucher): ConnectorPlan<{ remoteId?: string }> { return this.unsupported("create_purchase"); }
  getPurchase(_number: string): ConnectorPlan<unknown> { return this.unsupported("get_purchase"); }
  createReturn(_ret: ErpReturn): ConnectorPlan<{ remoteId?: string }> { return this.unsupported("create_return"); }
  createAdjustment(_adjustment: ErpAdjustment): ConnectorPlan<{ remoteId?: string }> { return this.unsupported("create_return"); }
  getVoucher(_localId: string, _kind: TallyVoucherType): ConnectorPlan<unknown> { return this.unsupported("get_voucher"); }
  createSettlement(_payment: ErpSettlement): ConnectorPlan<{ remoteId?: string }> { return this.unsupported("create_settlement"); }
  getPayments(): ConnectorPlan<unknown> { return this.unsupported("get_payments"); }
  getReceivables(): ConnectorPlan<unknown> { return this.unsupported("get_receivables"); }
  getPayables(): ConnectorPlan<unknown> { return this.unsupported("get_payables"); }

  sync(): ConnectorPlan[] {
    return [this.healthCheck()];
  }

  /** Default interpretation for transport-level failures shared by all connectors. */
  protected transportFailure(result: AgentInstructionResult): InterpretedResult | null {
    if (result.ok) return null;
    return {
      ok: false,
      summary: "Could not reach the system",
      code: result.code || "unreachable",
      detail: result.detail,
      retryable: result.retryable === true,
    };
  }

  abstract interpret(operation: ErpOperation, result: AgentInstructionResult): InterpretedResult;
}
