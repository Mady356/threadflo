export type CloudKind =
  | "sale"
  | "purchase"
  | "receipt"
  | "refund"
  | "supplier_payment"
  | "sales_return"
  | "purchase_return";
export type CloudJob = {
  id: string;
  business_id: string;
  connection_id: string;
  company_entity_id: string;
  organization_id: string;
  kind: CloudKind;
  record_id: string;
  snapshot: Record<string, any>;
  claim_token: string;
  status: string;
  remote_id?: string | null;
};
export type CloudOperation = {
  request_hash: string;
  status: "submitting" | "completed" | "uncertain";
  remote_id: string | null;
};
export type CloudOperationStore = {
  read(key: string): Promise<CloudOperation | null>;
  begin(key: string, hash: string): Promise<boolean>;
  complete(
    key: string,
    id: string,
    evidence: Record<string, unknown>,
  ): Promise<void>;
};
export type RemoteCheck = {
  reference: string;
  date: string;
  total: number;
  partyKey?: "customer_id" | "vendor_id";
  partyId?: string;
  accountId?: string;
  lines?: Array<{
    item_id: string;
    quantity: number;
    rate: number;
    tax_id: string;
    account_id: string;
    unit?: string;
    hsn_or_sac?: string;
    invoice_id?: string;
    invoice_item_id?: string;
  }>;
  allocations?: Array<{ id: string; amount: number }>;
  allocationKey?: "invoices" | "bills";
  parentKey?: string;
  parentId?: string;
};
export type CloudPlan = {
  key: string;
  path: string;
  listKey: string;
  objectKey: string;
  idKey: string;
  body: Record<string, unknown>;
  query?: Record<string, string>;
  knownRemoteId?: string;
  expected: RemoteCheck;
  localType?: string;
  localId?: string;
  openStatus?: "sent" | "open";
  remoteType?: string;
};
export class CloudReview extends Error {
  constructor(
    message: string,
    readonly uncertain = false,
  ) {
    super(message);
    this.name = "CloudReview";
  }
}
export class CloudWait extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudWait";
  }
}
