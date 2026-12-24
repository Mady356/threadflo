/**
 * Owner-supplied GST figures for the compliance review agent. They live here,
 * dated and sourced, so the engine never takes a threshold from memory. The
 * engine still receives them through `snapshot.config`; a caller that omits
 * them gets the safe behaviour (unplaced B2C inter-state invoices, six-digit HSN).
 *
 * Supplied by the owner on 19 Dec 2026. Have the accountant confirm both
 * before any filing relies on the agent.
 */
import type { DueDateRule } from "./compliance-calendar";
import type { GstComplianceSnapshot } from "./types";

type Config = GstComplianceSnapshot["config"];

/**
 * B2CL: unregistered buyer, inter-state supply, invoice value above ₹1,00,000.
 * Intra-state B2C of any value stays in B2CS. Lowered from ₹2,50,000 by CGST
 * Notification No. 12/2024-Central Tax, effective 1 Aug 2024. Invoices dated
 * before that are left unplaced for review rather than judged on this limit.
 */
export const REVIEWED_B2CL_THRESHOLD: NonNullable<Config["b2clThreshold"]> = {
  invoiceValuePaise: 10_000_000,
  source:
    "CGST Notification No. 12/2024-Central Tax (B2CL invoice value above ₹1,00,000); owner-supplied 2026-12-19",
  effectiveFrom: "2024-08-01",
};

/**
 * HSN digits by preceding-year AATO: four digits up to ₹5 crore, six above.
 * CGST Rule 46 / Notification 78/2020-Central Tax. Unknown AATO still falls
 * back to the reviewed six-digit minimum in `requiredHsnDigits`.
 */
export const REVIEWED_HSN_DIGITS: NonNullable<Config["hsnDigits"]> = {
  aatoAboveCrore: 5,
  digitsAbove: 6,
  digitsAtOrBelow: 4,
  source:
    "CGST Rule 46 / Notification 78/2020-Central Tax (4 digits up to ₹5 Cr AATO, 6 above); owner-supplied 2026-12-19",
};

export const REVIEWED_GST_CONFIG: Config = {
  b2clThreshold: REVIEWED_B2CL_THRESHOLD,
  hsnDigits: REVIEWED_HSN_DIGITS,
};

/**
 * Reviewed GST due-date rules for the compliance calendar. EMPTY on purpose:
 * no due date has been supplied and reviewed yet, and the calendar abstains
 * with `rules_not_reviewed` until one is. Add a rule only with its `source`
 * (the notification, rule or portal page) and the `reviewedOn` date, as
 * confirmed by the owner or the accountant. Do not fill this from memory.
 */
export const REVIEWED_DUE_DATE_RULES: DueDateRule[] = [];
