/**
 * Turns machine error codes into sentences a shop owner can act on.
 * Technical detail is kept separately and shown only under "View diagnostics".
 */

export type FriendlyError = { title: string; body: string; action: string };

type Ctx = { system?: string | null; device?: string | null; printer?: string | null; remaining?: number | null; mode?: string | null };

export function friendlyError(code: string | null | undefined, ctx: Ctx = {}): FriendlyError {
  const system = ctx.system || "the system";
  const device = ctx.device ? `the ${ctx.device}` : "the Bridge computer";
  const printer = ctx.printer || "the printer";
  switch (code) {
    case "source_snapshot_failed":
      return { title: "Tally master snapshot could not be saved.", body: "Review the diagnostic detail, then use Read Tally masters to verify the selected company and fetch a new snapshot. No accounting records were written.", action: "Review diagnostics" };
    case "submission_uncertain":
      return { title: "Check the printer before reprinting.", body: "The OS may have accepted a batch. Its physical output is unknown. Inspect the queue and labels, then explicitly authorise a reprint using the same barcodes.", action: "Review reprint" };
    case "tally_not_running":
      return { title: "Could not reach TallyPrime.", body: `Make sure TallyPrime is open on ${device} and its connectivity port is turned on.`, action: "Try again" };
    case "tally_no_company":
      return { title: "No company is open in TallyPrime.", body: `Open your company in TallyPrime on ${device}, then try again.`, action: "Try again" };
    case "tally_company_closed":
      return { title: "Your company isn't open in TallyPrime.", body: "TallyPrime is running, but a different company is open. Open the right company and try again.", action: "Try again" };
    case "tally_company_mismatch":
      return { title: "Tally company identity could not be verified.", body: "Open the selected company and check its saved GUID. Do not resend vouchers or select a different company to bypass this check.", action: "Review connection" };
    case "tally_target_pending":
      return { title: "Waiting for Bridge to verify TallyPrime.", body: `Keep the selected company open on ${device} while Bridge checks its identity.`, action: "Check Bridge" };
    case "tally_company_unpinned":
      return { title: "Select a Tally company first.", body: "Discover and select the intended company in ERP Connection so Bridge can verify its GUID before exchanging records.", action: "Review connection" };
    case "tally_missing_ledger":
      return { title: "A ledger is missing in Tally.", body: "Tally doesn't have one of the ledgers this entry uses. Create it in Tally or change the mapping under Advanced configuration.", action: "Review mapping" };
    case "tally_missing_item":
      return { title: "An item is missing in Tally.", body: "One of the items on this entry doesn't exist in Tally yet. Create it in Tally, then retry.", action: "Try again" };
    case "tally_period_closed":
      return { title: "Tally won't accept this date.", body: "The entry's date is outside the period open in Tally. Check the financial year in Tally.", action: "Try again" };
    case "tally_duplicate":
      return { title: "This entry is already in Tally.", body: "Tally already has a voucher for this record, so it wasn't posted again.", action: "View in Tally" };
    case "reconciliation_not_found":
      return { title: "No matching voucher was found in Tally.", body: "The stable Threadflo identity was checked. A person may now explicitly retry the original write.", action: "Review retry" };
    case "reconciliation_conflict":
      return { title: "Conflicting Tally vouchers need review.", body: "Multiple or mismatched vouchers were returned for this Threadflo identity. Do not resend the write.", action: "Review in Tally" };
    case "tally_rejected":
    case "tally_unexpected":
      return { title: "Tally didn't accept this entry.", body: "Tally replied with an error. The diagnostics show exactly what it said.", action: "View diagnostics" };
    case "success_unreachable":
      return { title: "We couldn't connect to Success ERP.", body: `Make sure Success ERP is running and reachable from ${device}.`, action: "Try again" };
    case "connect_refused":
    case "unreachable":
      return { title: `We couldn't connect to ${system}.`, body: `Make sure ${system} is running on ${device}.`, action: "Try again" };
    case "timeout":
      return { title: `${system} took too long to answer.`, body: `${system} may be busy. Wait a moment and try again.`, action: "Try again" };
    case "http_error":
      return { title: `${system} returned an error.`, body: "The request reached it but wasn't accepted. The diagnostics have the details.", action: "View diagnostics" };
    case "not_permitted":
      if (ctx.mode === "bridge_local_http") {
        return { title: "Bridge isn't allowed to reach this ERP address.", body: `Check the configured host and port for ${system} on ${device}. The address must be included in this computer's ERP configuration. View diagnostics for the rejected target.`, action: "Review connection" };
      }
      if (ctx.mode === "bridge_files") {
        return { title: "Bridge isn't allowed to use the exchange folder.", body: `Check the configured folder and its approval in the Bridge app on ${device}. View diagnostics for the rejected file operation.`, action: "View diagnostics" };
      }
      return { title: "Bridge blocked an operation.", body: "The requested operation is not permitted by this computer's configuration. View diagnostics before changing permissions.", action: "View diagnostics" };
    case "folder_missing":
    case "not_found":
      return { title: "The exchange folder is missing.", body: `Check the folder in Settings exists on ${device}.`, action: "Open settings" };
    case "odbc_unavailable":
      return { title: "Database connections aren't available yet.", body: "This version of Bridge can't read databases directly. Use import/export files for now.", action: "Change method" };
    case "not_supported":
    case "unsupported":
      return { title: "This isn't supported yet.", body: `${system} doesn't support this through Bridge yet.`, action: "OK" };
    case "interrupted":
      return ctx.remaining != null
        ? { title: "Printing stopped part-way.", body: `${ctx.remaining} label${ctx.remaining === 1 ? "" : "s"} may not have printed. Check the printer, then print the rest.`, action: "Print remaining" }
        : { title: "The connection dropped while this was being sent.", body: `${system} may already have it. Check ${system} before trying again so nothing is entered twice.`, action: "Retry" };
    case "printer_offline":
      return { title: `${printer} is offline.`, body: `Check it's switched on and connected to ${device}.`, action: "Try again" };
    case "printer_not_found":
      return { title: `${printer} wasn't found.`, body: `${device.replace(/^the /, "The ")} can't see this printer anymore. It may have been renamed or unplugged.`, action: "Try again" };
    case "printer_error":
      return { title: `${printer} reported a problem.`, body: "It may be out of labels or ribbon, or the cover may be open.", action: "Try again" };
    case "device_offline":
      return { title: `${ctx.device || "The Bridge computer"} is offline.`, body: "Jobs will wait and run as soon as it's back online.", action: "OK" };
    case "device_revoked":
      return { title: "This computer was removed from Bridge.", body: "Pair it again to use it.", action: "Pair device" };
    case "queue_full":
      return { title: "Too many jobs are waiting.", body: "Bridge is holding the maximum number of offline jobs. They'll continue when the connection returns.", action: "OK" };
    case "render_failed":
      return { title: "This label couldn't be prepared.", body: "Something in the template or label data couldn't be printed. Check the template.", action: "Edit template" };
    default:
      return { title: "Something went wrong.", body: "The diagnostics have the details.", action: "Try again" };
  }
}

