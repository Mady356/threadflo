import type { AccountingConnector } from "@/lib/integrations/accounting/connector";
import type {
  AccountingCustomerPayload,
  AccountingItemPayload,
  AccountingPurchasePayload,
  AccountingPurchaseReturnPayload,
  AccountingSalesInvoicePayload,
  AccountingSalesReturnPayload,
  AccountingSupplierPayload,
  ConnectionTestResult,
  SyncResult,
} from "@/lib/integrations/accounting/types";

const NOT_LIVE: SyncResult = {
  ok: false,
  status: "requires_review",
  message: "TallyPrime live posting is not enabled. No voucher was sent. Pair a local bridge or use the manual import file.",
  requiresReview: true,
};

/**
 * Provider-independent TallyPrime adapter.
 * The local bridge must dial out to threadflo. This class does not open
 * Tally's HTTP port and does not claim compatibility with a live company.
 */
export class TallyPrimeConnector implements AccountingConnector {
  readonly provider = "tally_prime";

  constructor(private readonly paired: boolean) {}

  async testConnection(): Promise<ConnectionTestResult> {
    if (!this.paired) {
      return { ok: false, message: "No Tally bridge is paired. Live company access was not tested." };
    }
    return { ok: false, message: "Bridge pairing exists, but a live TallyPrime company has not been verified." };
  }

  async syncCustomer(_customer: AccountingCustomerPayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async syncSupplier(_supplier: AccountingSupplierPayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async syncItem(_item: AccountingItemPayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async syncSalesInvoice(_invoice: AccountingSalesInvoicePayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async syncPurchaseEntry(_purchase: AccountingPurchasePayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async syncSalesReturn(_ret: AccountingSalesReturnPayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async syncPurchaseReturn(_ret: AccountingPurchaseReturnPayload): Promise<SyncResult> {
    return NOT_LIVE;
  }

  async disconnect(): Promise<void> {}
}

export function tallyVoucherXml(input: { voucherType: "Sales" | "Purchase"; reference: string; party: string; amount: number }) {
  const escaped = input.reference.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return [
    `<ENVELOPE>`,
    `<BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>`,
    `<VOUCHER VCHTYPE="${input.voucherType}" ACTION="Create">`,
    `<REFERENCE>${escaped}</REFERENCE>`,
    `<PARTYLEDGERNAME>${input.party.replace(/&/g, "&amp;")}</PARTYLEDGERNAME>`,
    `<AMOUNT>${input.amount.toFixed(2)}</AMOUNT>`,
    `</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY>`,
    `</ENVELOPE>`,
  ].join("");
}
