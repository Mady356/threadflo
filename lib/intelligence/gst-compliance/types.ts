/**
 * GST & compliance agent: snapshot and report shapes.
 *
 * Read/propose only. All money is integer paise. Rates are percentages as saved
 * by lib/tax/gst.ts (`GstLine.rate`, e.g. 5 or 18). The agent never files a
 * return, calls the GST portal / IRP / e-way bill systems, or posts to Tally.
 */
import type { TaxProfile } from "@/lib/tax/classification";
import type { GstRegistrationReview } from "@/lib/tax/compliance";
import type { GstSnapshot } from "@/lib/tax/gst";
import type { ContactGstStatus } from "@/lib/threadflo/contact-gst";

/** One append-only `item_tax_profiles` row (supabase/migrations/087_reviewed_gst.sql). */
export type ItemTaxProfileRevision = {
  id: string;
  itemMasterId: string;
  effectiveFrom: string;
  createdAt: string;
  profile: TaxProfile;
};

/** Staff-recorded supply facts used by `saleSupplyState` in lib/tax/sales.ts. */
export type SupplyFacts = {
  mode: "delivery" | "pickup" | null;
  deliveryState?: string;
  recipientState?: string;
  recipientAddressRecorded?: boolean;
  /** Anything other than a single destination needs review per docs/REVIEWED_GST.md. */
  structure?: "single" | "mixed" | "bill_to_ship_to" | "sez" | null;
};

export type MovementFacts = {
  /** null = not recorded, which can never become "not required". */
  moving: boolean | null;
  consignmentPaise?: number;
  exception?: "mandatory" | "exempt";
};

export type SalesInvoiceRecord = {
  id: string;
  number: string;
  date: string;
  status: "issued" | "cancelled";
  issuedAt?: string;
  /** Contact GST status (lib/threadflo/contact-gst.ts) at issue. */
  buyerRegistration?: ContactGstStatus;
  supply: SupplyFacts;
  movement?: MovementFacts;
  /** Quantity/unit/identity per saved tax line (`taxSnapshot.lines[].id`). */
  lines: {
    lineId: string;
    itemMasterId: string | null;
    quantity: number;
    unit: string;
  }[];
  /** `sales_visits.document.document.taxSnapshot` (gst-in-v1). Null = no reviewed snapshot. */
  taxSnapshot: GstSnapshot | null;
  irnEvidence?: { irn: string; ackDate: string } | null;
  ewayEvidence?: { number: string; generatedOn: string } | null;
  /** Free text from staff or customers. DATA only; the engine never reads it. */
  note?: string;
};

/** `sales_return_resolutions.tax_snapshot` as captured by migration 087. */
export type ReturnTaxSnapshot = {
  taxable: number;
  cgst: number;
  sgst: number;
  utgst: number;
  igst: number;
  reverseCharge: number;
  hsn: string;
  rate: number;
  profileId: string;
  originalLineId: string;
  originalInvoice: string | null;
  originalVersion: string;
  amount: number;
  roundOff: number;
};

export type CreditNoteRecord = {
  id: string;
  number: string;
  date: string;
  status: "issued" | "cancelled";
  originalInvoiceId: string;
  lines: {
    resolutionId: string;
    quantity: number;
    unit: string;
    taxSnapshot: ReturnTaxSnapshot | null;
  }[];
  note?: string;
};

export type TallyVoucherRecord = {
  voucherNumber: string;
  voucherType: "Sales" | "Credit Note";
  date: string;
  totalPaise: number;
  byRate: { rate: number; taxablePaise: number; taxPaise: number }[];
  narration?: string;
};

export type TallySnapshot = {
  exportedAt: string;
  company: string;
  vouchers: TallyVoucherRecord[];
};

export type GstComplianceSnapshot = {
  /** Date the report is prepared (used for IRP age and staleness). */
  asOf: string;
  period: { from: string; to: string };
  seller: {
    gstin: string;
    /** `company_entities.gst_registration_review`; null = not reviewed. */
    registration: GstRegistrationReview | null;
  };
  config: {
    /** B2CL limit from a reviewed source; never defaulted from memory. */
    b2clThreshold: {
      invoiceValuePaise: number;
      source: string;
      effectiveFrom: string;
    } | null;
    /** HSN digits by preceding-year AATO (Rule 46 / Notification 78/2020). */
    hsnDigits: {
      aatoAboveCrore: number;
      digitsAbove: number;
      digitsAtOrBelow: number;
      source: string;
    } | null;
  };
  profiles: ItemTaxProfileRevision[];
  /** May include earlier-period invoices referenced by credit notes. */
  invoices: SalesInvoiceRecord[];
  creditNotes: CreditNoteRecord[];
  tally: TallySnapshot | null;
};

export type FindingCode =
  | "snapshot_invalid"
  | "tax_snapshot_missing"
  | "buyer_gstin_invalid"
  | "seller_gstin_invalid"
  | "place_of_supply_review"
  | "place_of_supply_mismatch"
  | "interstate_mismatch"
  | "hsn_too_short"
  | "hsn_rule_unconfigured"
  | "profile_missing"
  | "profile_unreviewed"
  | "profile_not_used_on_invoice"
  | "rate_mismatch"
  | "tax_amount_inconsistent"
  | "inclusive_price_band"
  | "apparel_quantity_unclear"
  | "unsupported_treatment"
  | "series_gap"
  | "series_duplicate"
  | "irn_required_no_evidence"
  | "irn_cannot_determine"
  | "irn_reporting_window_passed"
  | "eway_required_no_evidence"
  | "eway_cannot_determine"
  | "eway_state_rules_review"
  | "b2cl_threshold_unconfigured"
  | "credit_note_original_missing"
  | "credit_note_tax_missing"
  | "tally_missing_voucher"
  | "tally_extra_voucher"
  | "tally_total_mismatch"
  | "tally_rate_mismatch"
  | "tally_duplicate_voucher"
  | "tally_not_supplied"
  | "tally_stale";

export type Finding = {
  code: FindingCode;
  severity: "blocking" | "warning";
  subject: {
    kind: "invoice" | "credit_note" | "series" | "period" | "tally";
    id: string;
  };
  message: string;
  /** Record IDs (invoice, line, profile, voucher) the finding rests on. */
  evidence: string[];
  fingerprint: string;
};

export type RateItem = {
  rate: number;
  taxablePaise: number;
  igstPaise: number;
  cgstPaise: number;
  sgstUtgstPaise: number;
};

export type ObligationStatus =
  | "not_required"
  | "required_evidence_recorded"
  | "required_evidence_missing"
  | "review_state_rules"
  | "cannot_determine";

export type Gstr1Draft = {
  label: "FOR ACCOUNTANT REVIEW - NOT FILED";
  filed: false;
  gstin: string;
  period: { from: string; to: string };
  b2b: {
    recipientGstin: string;
    invoices: {
      invoiceId: string;
      number: string;
      date: string;
      valuePaise: number;
      placeOfSupply: string;
      items: RateItem[];
    }[];
  }[];
  b2cl: {
    placeOfSupply: string;
    invoices: {
      invoiceId: string;
      number: string;
      date: string;
      valuePaise: number;
      items: RateItem[];
    }[];
  }[];
  b2cs: (RateItem & {
    supplyType: "intra" | "inter";
    placeOfSupply: string;
    invoiceIds: string[];
    creditNoteIds: string[];
  })[];
  cdnr: {
    recipientGstin: string;
    notes: {
      creditNoteId: string;
      number: string;
      date: string;
      originalInvoiceId: string;
      valuePaise: number;
      items: RateItem[];
    }[];
  }[];
  cdnur: {
    creditNoteId: string;
    number: string;
    date: string;
    originalInvoiceId: string;
    placeOfSupply: string;
    valuePaise: number;
    items: RateItem[];
  }[];
  hsn: {
    hsn: string;
    rate: number;
    unit: string;
    recipientType: "b2b" | "b2c";
    quantity: number;
    taxablePaise: number;
    igstPaise: number;
    cgstPaise: number;
    sgstUtgstPaise: number;
    invoiceIds: string[];
    creditNoteIds: string[];
  }[];
  documents: {
    kind: "invoice" | "credit_note";
    series: string;
    from: string;
    to: string;
    issued: number;
    cancelled: number;
    gaps: number[];
    duplicates: string[];
  }[];
};

export type GstComplianceReport = {
  agent: "gst-compliance";
  version: 1;
  status: "ready_for_accountant_review" | "blocked";
  reasons: { code: FindingCode; count: number }[];
  /** Hash of the figures and findings; identical input gives an identical revision. */
  revision: string;
  gstr1: Gstr1Draft;
  obligations: {
    invoiceId: string;
    irn: ObligationStatus;
    eway: ObligationStatus;
  }[];
  reconciliation: { supplied: boolean; matched: number; mismatches: Finding[] };
  findings: Finding[];
  caveats: string[];
  authorizedActions: [];
};
