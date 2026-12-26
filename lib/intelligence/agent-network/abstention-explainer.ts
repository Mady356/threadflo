/**
 * Agents explain what they couldn't answer (INT-AGT-008 item 22, build-for-review).
 *
 * Every agent abstains with a code rather than guessing. This module turns
 * those codes into owner-facing language: what is missing, what would fix it,
 * who can provide it and roughly how much effort it is. It then ranks the
 * fixes across many agent results by how many answers each one blocks: the
 * "data asks" list.
 *
 * The catalogue is plain data. Unknown codes get a generic explanation and
 * are flagged so the catalogue can be extended; they are never silently
 * dropped and never treated as "no problem". Pure and deterministic.
 */
import {
  cmp,
  sanitizeText,
  validSubject,
  type AgentId,
  type Subject,
  type SubjectKind,
} from "./shared";

export const EXPLAINER_VERSION = "abstention-explainer-v1" as const;

export type Provider = "owner" | "staff" | "accountant" | "integration";
export type Effort = "small" | "medium" | "large";
const EFFORT_RANK: Record<Effort, number> = { small: 0, medium: 1, large: 2 };

export type CatalogueEntry = {
  /** Plain explanation for the owner. `{source}` is replaced with the source label when one is given. */
  explanation: string;
  /** What data or decision would let the agent answer. */
  fix: string;
  providers: Provider[];
  effort: Effort;
  /** Codes with the same fix share an ask key so one fix is listed once. Defaults to the code. */
  ask?: string;
  /** Not urgent by policy (for example offline Tally queues, INT-W01). */
  notUrgent?: true;
};

const e = (
  explanation: string,
  fix: string,
  providers: Provider[],
  effort: Effort,
  extra: Partial<Pick<CatalogueEntry, "ask" | "notUrgent">> = {},
): CatalogueEntry => ({ explanation, fix, providers, effort, ...extra });

const RECONNECT = e(
  "A connection's sign-in has expired or been withdrawn, so its data stopped arriving.",
  "Reconnect the account from Settings → Connections (the owner signs in again).",
  ["owner"],
  "small",
  { ask: "reconnect_account" },
);
const TALLY_OFFLINE = e(
  "Tally or the Tally bridge on the shop computer was not reachable. Entries wait in the queue; nothing is lost.",
  "When convenient, open Tally on the shop computer with the right company loaded.",
  ["staff"],
  "small",
  { ask: "tally_offline", notUrgent: true },
);
const CUTOUT = e(
  "The automatic cut-out of the product from its background was not reliable, so the new background was not used.",
  "Reshoot on a plain, evenly lit background, or have staff check the cut-out by eye.",
  ["staff"],
  "medium",
  { ask: "cutout_failed" },
);
const IMPORT_CONFLICT = e(
  "While reading your old files, two records looked like they might be the same item or party. The agent will not merge them by guess.",
  "Staff confirm whether each pair is the same item or party.",
  ["staff"],
  "small",
  { ask: "import_conflicts" },
);
const RECEIVABLE_CONFLICT = e(
  "Threadflo and your accounting books disagree about this invoice's balance, so no reminder is drafted.",
  "Accountant confirms the correct balance for the invoice.",
  ["accountant"],
  "small",
  { ask: "receivable_balance_conflict" },
);
const MORE_HISTORY = e(
  "There are too few recorded sales or returns to describe a pattern. The agent does not guess or forecast.",
  "Keep recording; the pattern becomes visible with more history. Where a plan is needed now, state the quantity yourself.",
  ["owner"],
  "large",
  { ask: "more_history" },
);
const GST_PROFILE_MISSING = e(
  "An item has no GST profile (HSN code and rate), so its tax cannot be checked or costed.",
  "Add a reviewed GST profile to the item.",
  ["accountant", "staff"],
  "medium",
  { ask: "gst_profile_missing" },
);
const GST_PROFILE_UNREVIEWED = e(
  "An item's GST profile exists but has not been reviewed, so the agent does not rely on it.",
  "Accountant reviews and approves the item's GST profile.",
  ["accountant"],
  "small",
  { ask: "gst_profile_unreviewed" },
);
const PHOTOS_UNMEASURED = e(
  "Photo quality has not been measured yet, so the agent cannot say whether the photos are usable.",
  "Run the photo measurement step for these photos.",
  ["integration"],
  "small",
  { ask: "photos_not_measured" },
);
const BACKGROUND_PROVIDER = e(
  "Changing a photo background needs an approved image service that is not set up.",
  "Approve and configure a background service (separate decision on cost and data terms).",
  ["owner", "integration"],
  "large",
  { ask: "background_provider" },
);

/**
 * Catalogue of caveat and abstention codes. Codes were collected from the
 * build-for-review branches on 20 Dec 2026 (see
 * fixtures/agents/agent-network/scanned-codes.json) plus the house generic
 * codes. Wording is this module's choice and has not been reviewed by the owner.
 */
export const CATALOGUE: Readonly<Record<string, CatalogueEntry>> = {
  // House generic codes.
  source_missing: e(
    "A source this answer needs ({source}) has not been connected or supplied.",
    "Connect or upload {source}.",
    ["integration", "staff"],
    "medium",
  ),
  source_stale: e(
    "The latest data from {source} is older than the agent accepts, so it did not use it.",
    "Refresh or re-sync {source}.",
    ["integration", "staff"],
    "small",
  ),
  source_conflict: e(
    "Two sources disagree ({source}) and the agent will not pick one by guess.",
    "Decide which source is right for these records.",
    ["owner", "staff"],
    "small",
  ),
  permission: e(
    "The agent is not allowed to read data it needs ({source}).",
    "Grant read access to that area, or confirm it should stay closed.",
    ["owner"],
    "small",
  ),
  insufficient_history: MORE_HISTORY,
  unverified: e(
    "A fact is recorded but nobody has checked it yet, so the agent does not rely on it.",
    "Staff review and confirm the fact.",
    ["staff"],
    "small",
  ),
  insufficient_evidence: e(
    "There were not enough signals to judge this either way.",
    "Wait for the next sync or check the record by hand.",
    ["integration"],
    "small",
  ),
  snapshot_invalid: e(
    "The data handed to the agent was malformed, so it could not read it.",
    "Threadflo team checks the export or sync that produced it.",
    ["integration"],
    "medium",
  ),
  unknown: e(
    "The state of this record is unknown, so the agent made no judgement.",
    "Check the record by hand or wait for the next sync.",
    ["integration"],
    "small",
  ),

  // Returns insight.
  partial_coverage: e(
    "Some returns could not be matched to a product or order, so counts are lower bounds.",
    "Staff match the remaining returns to their orders.",
    ["staff"],
    "medium",
  ),
  sample_unknown: e(
    "Sold quantity for the period is unknown, so a return rate cannot be calculated.",
    "Connect sales for the same period.",
    ["integration"],
    "medium",
  ),
  sample_insufficient: MORE_HISTORY,
  unclassified: e(
    "Some return reasons could not be put into any reason group, so they are not counted in patterns.",
    "Staff record a clearer return reason when the parcel is inspected.",
    ["staff"],
    "small",
  ),
  sample_small: MORE_HISTORY,

  // Costing and pricing.
  cost_unknown: e(
    "A cost input for this item (fabric, job work, trims or packing) is not recorded, so no price floor is calculated.",
    "Record the missing cost input for the item.",
    ["owner"],
    "medium",
  ),
  input_conflict: e(
    "Two recorded cost inputs disagree, so the agent will not pick one.",
    "Confirm which cost is current.",
    ["owner"],
    "small",
  ),
  rate_varies_across_jobs: e(
    "The job-work rate for this item differs between jobs, so the agent will not choose one.",
    "State which job-work rate to use for costing.",
    ["owner"],
    "small",
  ),
  gst_profile_missing: GST_PROFILE_MISSING,
  gst_profile_not_approved: GST_PROFILE_UNREVIEWED,
  gst_unreviewed: GST_PROFILE_UNREVIEWED,

  // GST compliance.
  b2cl_threshold_unconfigured: e(
    "The B2C Large invoice threshold for this period is not set, so B2C Large and B2C Small invoices are not split.",
    "Accountant records the reviewed B2CL threshold in the GST settings.",
    ["accountant"],
    "small",
  ),
  hsn_rule_unconfigured: e(
    "The number of HSN digits your invoices must show depends on last year's turnover, which is not recorded.",
    "Accountant records the turnover band and HSN digit rule.",
    ["accountant"],
    "small",
  ),
  tax_snapshot_missing: e(
    "An invoice has no saved tax breakdown, so its GST cannot be checked.",
    "Re-save the invoice's tax details or re-sync it from billing.",
    ["staff"],
    "medium",
  ),
  profile_missing: GST_PROFILE_MISSING,
  profile_unreviewed: GST_PROFILE_UNREVIEWED,
  irn_cannot_determine: e(
    "The agent cannot tell whether e-invoicing (IRN) applies because the turnover band is not recorded.",
    "Accountant records whether e-invoicing applies to the business.",
    ["accountant"],
    "small",
  ),
  eway_cannot_determine: e(
    "The agent cannot tell whether an e-way bill was needed because consignment value or movement details are missing.",
    "Staff record the consignment value and movement for the invoice.",
    ["staff"],
    "small",
  ),
  eway_state_rules_review: e(
    "State-specific e-way bill rules for this movement have not been reviewed.",
    "Accountant reviews the state rule for these movements.",
    ["accountant"],
    "medium",
  ),
  place_of_supply_review: e(
    "The place of supply on an invoice is not clear from the records.",
    "Staff confirm the buyer's state on the invoice.",
    ["staff"],
    "small",
  ),
  apparel_quantity_unclear: e(
    "The quantity or unit (pieces or metres) is unclear, and the GST rate for apparel depends on the per-piece value.",
    "Staff confirm the unit and quantity on the invoice line.",
    ["staff"],
    "small",
  ),
  unsupported_treatment: e(
    "An invoice uses a tax treatment this agent does not check (for example export or SEZ).",
    "Accountant checks these invoices by hand.",
    ["accountant"],
    "medium",
  ),
  credit_note_original_missing: e(
    "A credit note does not point to its original invoice.",
    "Staff link the credit note to the original invoice.",
    ["staff"],
    "small",
  ),
  credit_note_tax_missing: e(
    "A credit note has no tax breakdown.",
    "Staff add the tax breakdown to the credit note.",
    ["staff"],
    "small",
  ),
  tally_not_supplied: e(
    "No Tally export was supplied, so Threadflo invoices were not compared with your books.",
    "Accountant or staff export the period's sales vouchers from Tally.",
    ["accountant", "integration"],
    "medium",
  ),
  tally_stale: e(
    "The Tally export is older than the end of the period, so the comparison would be incomplete.",
    "Export the period again from Tally after the last entry.",
    ["accountant", "integration"],
    "small",
  ),

  // Listing studio.
  evidence_unavailable: e(
    "There is no reviewed product information for this design, so no listing draft was made.",
    "Staff record and confirm the product facts (fabric, work, measurements).",
    ["staff"],
    "medium",
  ),
  no_hero_photo: e(
    "No photo is good enough to be the main listing photo.",
    "Reshoot a clear front photo of the piece.",
    ["staff"],
    "medium",
  ),
  missing_angles: e(
    "Photos for some required views (for example back, border or pallu) are missing.",
    "Shoot the missing views.",
    ["staff"],
    "medium",
  ),
  unreviewed_facts: e(
    "Some product facts are waiting for staff confirmation, so they were left out.",
    "Staff confirm or correct the pending facts.",
    ["staff"],
    "small",
  ),
  colour_cast_risk: e(
    "The photo's colour may not match the real piece, so the agent did not rely on it.",
    "Reshoot in daylight or with a colour card in frame.",
    ["staff"],
    "medium",
  ),
  image_quality: e(
    "The photos failed basic quality checks (blur, exposure or size).",
    "Reshoot the failing photos.",
    ["staff"],
    "medium",
  ),
  variant_mapping_missing: e(
    "A colourway has no verified one-to-one Shopify variant, so the agent will not guess the match.",
    "Staff verify the variant mapping. Variants are never pooled.",
    ["staff"],
    "small",
  ),
  photos_not_measured: PHOTOS_UNMEASURED,
  not_measured: PHOTOS_UNMEASURED,
  colour_reference_unknown: e(
    "No reference colour is recorded for the piece, so the photo colour cannot be checked.",
    "Staff record the colour name or a reference swatch.",
    ["staff"],
    "small",
  ),
  evidence_stale: e(
    "Product information is older than the agent accepts.",
    "Staff re-confirm the product facts.",
    ["staff"],
    "small",
  ),
  needs_segmenter: e(
    "Changing the background needs a cut-out model that is not set up on this system.",
    "Set up the approved cut-out model (an engineering step).",
    ["integration"],
    "large",
  ),
  needs_scene_provider: BACKGROUND_PROVIDER,
  needs_provider: BACKGROUND_PROVIDER,
  mask_ghosted: CUTOUT,
  mask_fragmented: CUTOUT,
  mask_whole_frame: CUTOUT,
  mask_size_mismatch: CUTOUT,
  subject_not_found: CUTOUT,
  models_disagree: CUTOUT,
  item_master_missing: e(
    "The design has no item master record, so a listing cannot carry its code.",
    "Staff create the item master record.",
    ["staff"],
    "small",
    { ask: "item_master" },
  ),
  item_master_not_active: e(
    "The design's item master record is not active.",
    "Staff reactivate or replace the item master record.",
    ["staff"],
    "small",
    { ask: "item_master" },
  ),
  hsn_missing: e(
    "The item has no HSN code.",
    "Accountant adds the HSN code.",
    ["accountant"],
    "small",
  ),
  sku_missing: e(
    "A variant has no SKU.",
    "Staff assign the SKU.",
    ["staff"],
    "small",
  ),
  option_value_missing: e(
    "A size or colour value is missing on a variant.",
    "Staff fill in the option value.",
    ["staff"],
    "small",
  ),

  // Wholesale catalogue.
  tier_not_recorded: e(
    "The buyer's price tier is not recorded, so no catalogue is prepared for them.",
    "Record the buyer's price tier.",
    ["owner"],
    "small",
    { ask: "buyer_tier" },
  ),
  unknown_tier: e(
    "The buyer's recorded tier is not one of your configured tiers.",
    "Correct the buyer's tier or add the tier.",
    ["owner"],
    "small",
    { ask: "buyer_tier" },
  ),
  price_missing_for_tier: e(
    "There is no wholesale price for this item at the buyer's tier, so it was left out.",
    "Set the tier price for the item.",
    ["owner"],
    "small",
  ),
  catalogue_abstained: e(
    "The catalogue was held because of the other gaps listed here.",
    "Resolve the gaps listed for the catalogue.",
    ["owner"],
    "small",
  ),

  // Buyer follow-up.
  accounting_says_paid: RECEIVABLE_CONFLICT,
  accounting_says_due: RECEIVABLE_CONFLICT,
  accounting_balance_differs: RECEIVABLE_CONFLICT,
  overpaid_or_misapplied: e(
    "Recorded payments are more than the invoice, so a payment may be applied to the wrong invoice.",
    "Accountant checks which invoice the payment belongs to.",
    ["accountant"],
    "small",
  ),
  disputed: e(
    "The invoice is marked disputed, so no reminder is drafted.",
    "Settle or clear the dispute when ready.",
    ["owner"],
    "small",
  ),
  invalid_amount: e(
    "An invoice or payment amount could not be read.",
    "Staff correct the amount.",
    ["staff"],
    "small",
  ),

  // Festive planner.
  no_merchant_intent: e(
    "You have not stated a planning quantity for this festival. The agent does not forecast demand.",
    "State the quantity (or the change on last year) you plan for this festival.",
    ["owner"],
    "small",
    { ask: "festival_quantity" },
  ),
  conflicting_intent: e(
    "Two different planning quantities are recorded for this festival.",
    "Keep one planning quantity.",
    ["owner"],
    "small",
    { ask: "festival_quantity" },
  ),
  invalid_intent: e(
    "The planning quantity recorded for this festival could not be read.",
    "Re-enter the planning quantity.",
    ["owner"],
    "small",
    { ask: "festival_quantity" },
  ),
  conflicting_history: e(
    "Last season's records for this item disagree, so they were not used.",
    "Staff confirm last season's figure.",
    ["staff"],
    "medium",
  ),
  min_history_not_reviewed: e(
    "How much history is enough to use last year as a base has not been decided.",
    "Decide the minimum history rule.",
    ["owner"],
    "small",
  ),
  invalid_lead_time: e(
    "A step's lead time (for example dyeing or embroidery) is missing or unreadable.",
    "Record the usual lead time for the step.",
    ["owner", "staff"],
    "small",
    { ask: "lead_times" },
  ),
  missing_lead_times: e(
    "Lead times for production steps are not recorded.",
    "Record the usual lead time for each step.",
    ["owner", "staff"],
    "small",
    { ask: "lead_times" },
  ),
  calendar_not_reviewed: e(
    "This year's festival dates have not been reviewed.",
    "Owner confirms the festival calendar for the year.",
    ["owner"],
    "small",
  ),
  invalid_dates: e(
    "A festival entry has unreadable dates.",
    "Correct the festival dates.",
    ["staff"],
    "small",
  ),
  duplicate_event: e(
    "The same festival is entered twice.",
    "Remove the duplicate festival entry.",
    ["staff"],
    "small",
  ),

  // Karigar planner.
  capacity_unknown: e(
    "A karigar's weekly capacity is not recorded, so their work cannot be scheduled.",
    "Record the karigar's usual pieces per week.",
    ["staff"],
    "small",
  ),
  duplicate_karigar: e(
    "The same karigar appears twice in the records.",
    "Merge or correct the karigar entries.",
    ["staff"],
    "small",
  ),
  non_piece_output: e(
    "A job's output is not counted in pieces, so capacity cannot be planned for it.",
    "Record the job's output in pieces.",
    ["staff"],
    "small",
  ),
  job_due_missing: e(
    "A karigar job has no due date.",
    "Record the due date.",
    ["staff"],
    "small",
  ),
  load_unplaced: e(
    "Some work could not be placed with any karigar inside the planning horizon.",
    "Decide whether to add a karigar, move the date or reduce the quantity.",
    ["owner"],
    "medium",
  ),
  materials_not_supplied: e(
    "Material for a job is not recorded as issued to the karigar.",
    "Staff confirm the material was issued.",
    ["staff"],
    "small",
    { ask: "material_issue" },
  ),
  material_unverified: e(
    "Material availability for a job has not been checked.",
    "Staff confirm the material is available.",
    ["staff"],
    "small",
    { ask: "material_issue" },
  ),
  need_by_invalid: e(
    "A need-by date could not be read.",
    "Correct the need-by date.",
    ["staff"],
    "small",
  ),
  piece_rate_unknown: e(
    "A karigar's piece rate is not recorded, so the job cost is unknown.",
    "Record the agreed piece rate.",
    ["owner"],
    "small",
  ),

  // Customer assistance (staff-first).
  catalogue_missing: e(
    "The product catalogue was not available to the reply helper.",
    "Connect the catalogue source.",
    ["integration"],
    "medium",
  ),
  catalogue_stale: e(
    "The product catalogue is older than the reply helper accepts.",
    "Refresh the catalogue.",
    ["integration"],
    "small",
  ),
  orders_unchecked: e(
    "Order records were not checked for this message, so the draft does not mention order status.",
    "Give the staff member access to orders, or check the order by hand.",
    ["owner", "staff"],
    "small",
  ),
  unverified_claim: e(
    "A customer's claim (for example that they paid) cannot be confirmed from the records.",
    "Staff check the payment or order record before replying.",
    ["staff"],
    "small",
  ),
  availability_unknown: e(
    "Stock for this item is unknown, so the draft does not promise availability.",
    "Staff check the shelf or the stock record.",
    ["staff"],
    "small",
  ),
  ambiguous: e(
    "The message matches more than one product.",
    "Staff pick the product the customer means.",
    ["staff"],
    "small",
  ),
  not_in_catalogue: e(
    "The customer asked about something that is not in the catalogue.",
    "Staff check whether the item exists under another name.",
    ["staff"],
    "small",
  ),

  // Connection health.
  never_synced: e(
    "A connection has never completed a sync.",
    "Finish setting up the connection.",
    ["integration", "owner"],
    "medium",
  ),
  stale_two_cadences: e(
    "A connection has missed two expected syncs.",
    "Check the connection in Settings → Connections.",
    ["integration"],
    "small",
  ),
  status_unrecognised: e(
    "A connection reported a status Threadflo does not recognise.",
    "Threadflo team checks the connection.",
    ["integration"],
    "small",
  ),
  disconnected_not_monitored: e(
    "A connection is switched off, so it is not being watched.",
    "Reconnect it if you still use it.",
    ["owner"],
    "small",
  ),
  reauthorization_required: RECONNECT,
  reconnect_required: RECONNECT,
  meta_token_expired: RECONNECT,
  meta_token_expiring_soon: RECONNECT,
  zoho_oauth_refresh_failed: RECONNECT,
  auth_expired: RECONNECT,
  credential_rekey_pending: e(
    "A stored credential is waiting to be re-secured.",
    "Threadflo team completes the credential update.",
    ["integration"],
    "medium",
    { ask: "credential_store" },
  ),
  credential_unreadable: e(
    "A stored credential cannot be read.",
    "Reconnect the account so a fresh credential is stored.",
    ["owner", "integration"],
    "medium",
    { ask: "credential_store" },
  ),
  bridge_heartbeat_never_seen: TALLY_OFFLINE,
  bridge_heartbeat_stale: TALLY_OFFLINE,
  bridge_offline: TALLY_OFFLINE,
  bridge_device_revoked: e(
    "The Tally bridge device has been removed from Threadflo.",
    "Pair the shop computer's bridge again if Tally posting is still wanted.",
    ["owner"],
    "small",
  ),
  tally_not_running: TALLY_OFFLINE,
  tally_not_running_burst: TALLY_OFFLINE,
  tally_not_running_intermittent: TALLY_OFFLINE,
  tally_company_unavailable: TALLY_OFFLINE,
  target_not_running: TALLY_OFFLINE,
  tally_company_review: e(
    "The Tally company loaded on the shop computer is not the one Threadflo expects.",
    "Accountant confirms which Tally company Threadflo should post to.",
    ["accountant"],
    "small",
    { ask: "books_company" },
  ),
  rate_limit_interrupted: e(
    "A provider asked Threadflo to slow down; the sync will continue on its own.",
    "Nothing needed unless it repeats.",
    ["integration"],
    "small",
  ),
  unrecognised_recent_error: e(
    "A connection returned an error Threadflo does not recognise.",
    "Threadflo team checks the error.",
    ["integration"],
    "medium",
  ),

  // Books posting.
  uncertain_outcome_needs_readback: e(
    "It is not certain whether an entry reached your books. It will not be sent again until checked.",
    "Accountant checks whether the entry is already in the books.",
    ["accountant"],
    "small",
  ),
  company_mismatch_or_unpinned: e(
    "The books company is not pinned or does not match, so nothing is posted.",
    "Accountant confirms which books company to use.",
    ["accountant"],
    "small",
    { ask: "books_company" },
  ),
  mapping_changed_review: e(
    "A ledger or item mapping changed after entries were queued.",
    "Accountant reviews the changed mapping.",
    ["accountant"],
    "small",
  ),
  validation_rejected: e(
    "Your books rejected an entry (for example a missing ledger or item).",
    "Accountant adds the missing ledger or item, then the entry can be proposed again.",
    ["accountant"],
    "medium",
  ),

  // Merchant onboarding review cases.
  cross_source_conflict: IMPORT_CONFLICT,
  cross_source_same_code: IMPORT_CONFLICT,
  same_name_needs_review: IMPORT_CONFLICT,
  similar_name_not_identity: IMPORT_CONFLICT,
  duplicate_code_in_file: IMPORT_CONFLICT,
  duplicate_party_gstin: IMPORT_CONFLICT,
  same_pan_other_registration: IMPORT_CONFLICT,
  same_party_name_no_gstin: IMPORT_CONFLICT,
};

/**
 * Codes the scan found that are findings or states, not abstentions: the
 * agent did answer. They are ignored by the data-asks list and counted.
 */
export const NOT_ABSTENTION: ReadonlySet<string> = new Set([
  "fresh",
  "sample_adequate",
  "insufficient_stock",
  // Returns reason clusters and costing case kinds: answers, not gaps.
  "size_runs_small",
  "size_runs_large",
  "colour_differs_from_photo",
  "fabric_feel",
  "stitching_defect",
  "damaged_in_transit",
  "changed_mind",
  "courier_rto",
  "price_proposal",
  "price_below_floor",
  "slow_stock_proposal",
  // GST findings: the agent checked and found a problem.
  "buyer_gstin_invalid",
  "seller_gstin_invalid",
  "place_of_supply_mismatch",
  "interstate_mismatch",
  "hsn_too_short",
  "profile_not_used_on_invoice",
  "rate_mismatch",
  "tax_amount_inconsistent",
  "inclusive_price_band",
  "series_gap",
  "series_duplicate",
  "irn_required_no_evidence",
  "irn_reporting_window_passed",
  "eway_required_no_evidence",
  "tally_missing_voucher",
  "tally_extra_voucher",
  "tally_total_mismatch",
  "tally_rate_mismatch",
  "tally_duplicate_voucher",
  // Photo findings.
  "blurred",
  "low_resolution",
  "overexposed",
  "underexposed",
  "busy_background",
  "background_tint",
  "extreme_aspect",
  "too_small",
  "possibly_soft",
  "product_small_in_frame",
  "subject_cropped_by_frame",
  "low_contrast_with_product",
  "soft_edges",
  "scene_blank",
  "scene_busy_behind_product",
  "scene_wrong_size",
  "colour_mismatch_risk",
  // Listing variant findings and staff-confirm kinds.
  "duplicate_option_values",
  "duplicate_sku",
  "sku_differs_from_item_master",
  "no_distinguishing_option",
  "shopify_limits",
  "inventory_policy",
  "set_price",
  "approve_publish",
  "background_provider",
  // Exclusions that are answers.
  "out_of_stock",
  "variant_out_of_stock",
  "opted_out",
  "no_products",
  "window_ended",
  "beyond_horizon",
  "open_production_late_for_event",
  "finishes_after_need_by",
  // Safety flags.
  "untrusted_instruction",
]);

export type AbstentionInput = {
  agent: AgentId | string;
  /** Id of the answer or case the agent could not give. One answer can carry several codes. */
  answer: string;
  code: string;
  /** Optional source label, e.g. "Shiprocket", "Tally export". Untrusted text; sanitised. */
  source?: string;
  subject?: Subject;
};

export type Explanation = {
  code: string;
  /** Catalogue key actually used (the code, its family before ":", or "unknown_code"). */
  matched: string;
  known: boolean;
  explanation: string;
  fix: string;
  providers: Provider[];
  effort: Effort;
  ask: string;
  notUrgent: boolean;
};

const GENERIC: CatalogueEntry = {
  explanation:
    "An agent could not answer for a reason this summary cannot explain yet (code {code}).",
  fix: "Ask the Threadflo team to add this code to the explainer catalogue.",
  providers: [],
  effort: "small",
};

const normalise = (code: string) =>
  code
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:.-]/g, "")
    .slice(0, 80);

export function explain(rawCode: string, source?: string): Explanation {
  const code = normalise(String(rawCode ?? ""));
  const family = code.includes(":") ? code.slice(0, code.indexOf(":")) : code;
  const matched = CATALOGUE[code] ? code : CATALOGUE[family] ? family : null;
  const entry = matched ? CATALOGUE[matched] : GENERIC;
  const label = source ? sanitizeText(source, 60).text : "";
  const fill = (s: string) =>
    s
      .replace(/ \(\{source\}\)/g, label ? ` (${label})` : "")
      .replace(/\{source\}/g, label || "the source")
      .replace(/\{code\}/g, code || "empty");
  return {
    code,
    matched: matched ?? "unknown_code",
    known: matched !== null,
    explanation: fill(entry.explanation),
    fix: fill(entry.fix),
    providers: [...entry.providers],
    effort: entry.effort,
    ask: matched ? (entry.ask ?? matched) : `unknown:${code}`,
    notUrgent: entry.notUrgent === true,
  };
}

export type DataAsk = {
  /** Ask key plus source, e.g. "source_missing@Shiprocket". */
  key: string;
  rank: number;
  explanation: string;
  fix: string;
  providers: Provider[];
  effort: Effort;
  notUrgent: boolean;
  known: boolean;
  /** Distinct answers this fix would unblock. */
  blockedAnswers: number;
  agents: string[];
  codes: string[];
  subjects: Subject[];
  answers: string[];
};

export type DataAsksResult = {
  version: typeof EXPLAINER_VERSION;
  asks: DataAsk[];
  /** Codes with no catalogue entry, for the catalogue backlog. */
  unmapped: { code: string; agents: string[]; occurrences: number }[];
  /** Findings passed in by mistake; ignored. */
  ignoredFindings: number;
  rejectedInputs: number;
  authorizedActions: [];
};

/**
 * Ranking: answers blocked (desc), then agents affected (desc), then effort
 * (small first), then not-urgent asks last among equals, then key.
 */
export function aggregateDataAsks(inputs: AbstentionInput[]): DataAsksResult {
  type Acc = {
    ex: Explanation;
    key: string;
    answers: Set<string>;
    agents: Set<string>;
    codes: Set<string>;
    subjects: Map<string, Subject>;
  };
  const acc = new Map<string, Acc>();
  const unmapped = new Map<
    string,
    { agents: Set<string>; occurrences: number }
  >();
  let ignoredFindings = 0;
  let rejectedInputs = 0;
  for (const input of inputs) {
    if (
      !input ||
      typeof input.code !== "string" ||
      typeof input.answer !== "string" ||
      !input.answer
    ) {
      rejectedInputs += 1;
      continue;
    }
    const agent =
      sanitizeText(String(input.agent ?? "unknown"), 40).text || "unknown";
    const code = normalise(input.code);
    if (!code) {
      rejectedInputs += 1;
      continue;
    }
    if (NOT_ABSTENTION.has(code)) {
      ignoredFindings += 1;
      continue;
    }
    const ex = explain(code, input.source);
    if (!ex.known) {
      const u = unmapped.get(code) ?? {
        agents: new Set<string>(),
        occurrences: 0,
      };
      u.agents.add(agent);
      u.occurrences += 1;
      unmapped.set(code, u);
    }
    const sourceLabel = input.source ? sanitizeText(input.source, 60).text : "";
    const key = sourceLabel ? `${ex.ask}@${sourceLabel}` : ex.ask;
    const a = acc.get(key) ?? {
      ex,
      key,
      answers: new Set<string>(),
      agents: new Set<string>(),
      codes: new Set<string>(),
      subjects: new Map<string, Subject>(),
    };
    a.answers.add(`${agent}/${input.answer}`);
    a.agents.add(agent);
    a.codes.add(code);
    if (input.subject && validSubject(input.subject))
      a.subjects.set(`${input.subject.kind}:${input.subject.id}`, {
        kind: input.subject.kind,
        id: input.subject.id,
      });
    acc.set(key, a);
  }
  const asks = [...acc.values()]
    .map((a): Omit<DataAsk, "rank"> => ({
      key: a.key,
      explanation: a.ex.explanation,
      fix: a.ex.fix,
      providers: a.ex.providers,
      effort: a.ex.effort,
      notUrgent: a.ex.notUrgent,
      known: a.ex.known,
      blockedAnswers: a.answers.size,
      agents: [...a.agents].sort(),
      codes: [...a.codes].sort(),
      subjects: [...a.subjects.values()].sort((x, y) =>
        cmp(`${x.kind}:${x.id}`, `${y.kind}:${y.id}`),
      ),
      answers: [...a.answers].sort(),
    }))
    .sort(
      (x, y) =>
        y.blockedAnswers - x.blockedAnswers ||
        y.agents.length - x.agents.length ||
        EFFORT_RANK[x.effort] - EFFORT_RANK[y.effort] ||
        Number(x.notUrgent) - Number(y.notUrgent) ||
        cmp(x.key, y.key),
    )
    .map((a, i) => ({ ...a, rank: i + 1 }));
  return {
    version: EXPLAINER_VERSION,
    asks,
    unmapped: [...unmapped.entries()]
      .map(([code, u]) => ({
        code,
        agents: [...u.agents].sort(),
        occurrences: u.occurrences,
      }))
      .sort((a, b) => b.occurrences - a.occurrences || cmp(a.code, b.code)),
    ignoredFindings,
    rejectedInputs,
    authorizedActions: [],
  };
}

/**
 * Adapter: plain data describing where an agent's result keeps its codes.
 * Paths use "." between keys and "[]" to iterate an array, e.g.
 * `{ each: "plans[]", code: "quantity.reason", answer: "fingerprint" }`.
 * Adapters live in fixtures so this module never imports other agents.
 */
export type AdapterRule = {
  /** Path to the items to scan. "" means the result itself. */
  each: string;
  /** Path (relative to each item) to a code string or array of code strings. */
  code: string;
  /** Path to the answer id. Defaults to "<agent>#<index>". */
  answer?: string;
  subjectKind?: SubjectKind;
  /** Path to the subject id. */
  subjectId?: string;
  /** Literal source label for every code this rule yields. */
  source?: string;
  /** Only scan items whose value at `path` equals `equals`. */
  when?: { path: string; equals: string | number | boolean | null };
};
export type ResultAdapter = {
  agent: string;
  branch?: string;
  rules: AdapterRule[];
};

function walk(value: unknown, path: string): unknown[] {
  if (!path) return [value];
  let current: unknown[] = [value];
  for (const raw of path.split(".")) {
    const iterate = raw.endsWith("[]");
    const key = iterate ? raw.slice(0, -2) : raw;
    const next: unknown[] = [];
    for (const v of current) {
      const got = key
        ? v && typeof v === "object"
          ? (v as Record<string, unknown>)[key]
          : undefined
        : v;
      if (iterate) {
        if (Array.isArray(got)) next.push(...got);
      } else if (got !== undefined) next.push(got);
    }
    current = next;
  }
  return current;
}
const first = (v: unknown, path?: string) =>
  path ? walk(v, path)[0] : undefined;

export function extractAbstentions(
  adapter: ResultAdapter,
  result: unknown,
): AbstentionInput[] {
  const out: AbstentionInput[] = [];
  for (const rule of adapter.rules ?? []) {
    walk(result, rule.each).forEach((item, index) => {
      if (rule.when && first(item, rule.when.path) !== rule.when.equals) return;
      const codes = walk(item, rule.code).flatMap((c) =>
        Array.isArray(c) ? c : [c],
      );
      const answerRaw = first(item, rule.answer);
      const answer =
        typeof answerRaw === "string" || typeof answerRaw === "number"
          ? String(answerRaw)
          : `${adapter.agent}#${rule.each || "root"}#${index}`;
      const sid = first(item, rule.subjectId);
      const subject =
        rule.subjectKind && (typeof sid === "string" || typeof sid === "number")
          ? { kind: rule.subjectKind, id: String(sid) }
          : undefined;
      for (const code of codes) {
        if (typeof code !== "string" || !code) continue;
        out.push({
          agent: adapter.agent,
          answer,
          code,
          ...(rule.source ? { source: rule.source } : {}),
          ...(subject && validSubject(subject) ? { subject } : {}),
        });
      }
    });
  }
  return out;
}
