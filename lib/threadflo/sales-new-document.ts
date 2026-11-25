import type { Bootstrap } from "@/lib/workspace-bootstrap";
import { accountingToday } from "./accounting-date";
import type { VoucherDocument } from "./voucher-config";

/** Shared empty-sale defaults. A source-linked task must deliberately attach
 * its original customer/location; it must not copy old issued totals or tax. */
export function newSaleDocument(
  workspace: Bootstrap,
  userId: string,
): VoucherDocument {
  const localDate = accountingToday(),
    entity = workspace.entities.find((e) => e.id === workspace.activeEntityId),
    location =
      workspace.locations.find(
        (l) => l.company_entity_id === workspace.activeEntityId && l.id === entity?.default_godown_id,
      ) ||
      workspace.locations.find(
        (l) => l.company_entity_id === workspace.activeEntityId,
      );
  return {
    id: crypto.randomUUID(),
    form: "si",
    h: {
      retail_workflow_version: 1,
      series: "MAIN",
      vchr: "Auto on confirmation",
      date: localDate,
      acc_date: localDate,
      gst_reviewed: true,
      supply_mode: "pickup",
      seller_gstin: entity?.gstin || "",
      company_entity_id: workspace.activeEntityId,
      godown: location?.id || "",
      from: location?.id || "",
      to: "",
      inv_ac: "Purchase A/C",
      sales_ac: "Sales A/C",
      job_ac: "Job work A/C",
      buyer_gstin: entity?.gstin || "",
      party: "",
      sale_type: "Retail",
      salesperson: userId,
      stage: "Embroidery",
      settlement: "Pending supplier confirmation",
      reason: "Damaged",
      outcome: "Refund",
      rate_status: "Accepted",
      reverse: false,
    },
    lines: [],
    conf: {},
    history: [],
  };
}
