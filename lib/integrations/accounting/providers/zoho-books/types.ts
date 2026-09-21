export type ZohoTokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  api_domain: string;
  token_type?: string;
  account_server?: string;
  scope?: string;
};

export type ZohoOrganization = {
  organization_id: string;
  name: string;
  currency_code?: string;
  is_default_org?: boolean;
};

export type ZohoContact = {
  contact_id: string;
  contact_name: string;
  contact_type?: string;
  gst_no?: string;
  email?: string;
  phone?: string;
};

export type ZohoItem = {
  item_id: string;
  name: string;
  sku?: string;
  rate?: number;
  purchase_rate?: number;
  hsn_or_sac?: string;
  unit?: string;
};

export type ZohoInvoice = {
  invoice_id: string;
  invoice_number?: string;
};

export type ZohoBill = {
  bill_id: string;
  bill_number?: string;
};

export type ZohoApiErrorBody = {
  code?: number | string;
  message?: string;
};
