// Pull request states, read from the GitHub REST API on 21 December 2026.
// A merged pull request is not deployment evidence. absorbedBy marks a closed
// pull request whose head commit is on main through that release, so its work
// landed even though the pull request itself was never merged.
export type PullState = "Merged" | "Draft" | "Open" | "Closed";
export type PullRecord = { title: string; state: PullState; absorbedBy?: number };

export const PULLS_CHECKED_ON = "21 December 2026";

export const pullRequests = {
  2: { title: "Smart Capture infrastructure audit", state: "Merged" },
  4: { title: "Simplify invoice capture, item photos and review", state: "Merged" },
  6: { title: "Tally GUID bootstrap and Bridge connection errors", state: "Merged" },
  7: { title: "Verify the Tally company before staging masters", state: "Merged" },
  8: { title: "Keep typed Tally XML fields", state: "Merged" },
  10: { title: "Guide Bridge setup and reconcile Tally exports", state: "Merged" },
  11: { title: "Living Map phase 1: product graph and measurement", state: "Merged" },
  13: { title: "Reviewed GST, IRN and e-way rules", state: "Merged" },
  19: { title: "Specialist capture sessions", state: "Merged" },
  21: { title: "Partial receipts and supplier returns", state: "Merged" },
  23: { title: "Job amendments and stock recovery", state: "Merged" },
  41: { title: "Connect the More screens", state: "Merged" },
  44: { title: "Review uncertain print jobs", state: "Closed", absorbedBy: 136 },
  51: { title: "Tally Bridge research reads", state: "Merged" },
  64: { title: "PWA pilot readiness", state: "Merged" },
  65: { title: "Pause Tally reads while offline", state: "Merged" },
  66: { title: "Living Map engineering knowledge", state: "Merged" },
  70: { title: "Read-only internal Control Room", state: "Closed", absorbedBy: 136 },
  75: { title: "Open a scanned piece in Production", state: "Closed", absorbedBy: 136 },
  76: { title: "Living Map and Control Room V1", state: "Closed", absorbedBy: 136 },
  77: { title: "Import items, suppliers and customers", state: "Closed", absorbedBy: 136 },
  79: { title: "Prepare a customer reply from product facts", state: "Closed", absorbedBy: 136 },
  81: { title: "Advertising agent phase 2", state: "Closed", absorbedBy: 136 },
  83: { title: "Advertising agent phase 3", state: "Closed", absorbedBy: 136 },
  84: { title: "Review advertising proposals", state: "Closed", absorbedBy: 136 },
  85: { title: "Product & Stock agent V1", state: "Closed", absorbedBy: 136 },
  86: { title: "Control Room V2", state: "Closed", absorbedBy: 136 },
  87: { title: "Product & Stock agent V2", state: "Closed", absorbedBy: 136 },
  88: { title: "Test WhatsApp messages in the communication lab", state: "Closed", absorbedBy: 136 },
  89: { title: "Review stock recommendations before posting", state: "Closed", absorbedBy: 136 },
  90: { title: "Track order handoffs and exceptions", state: "Closed", absorbedBy: 136 },
  91: { title: "Cash & Reconciliation agent V1", state: "Closed", absorbedBy: 136 },
  92: { title: "Reconcile bank statements and courier payments", state: "Closed", absorbedBy: 136 },
  93: { title: "Inspect social search results", state: "Closed", absorbedBy: 136 },
  96: { title: "Review external intelligence as a founder", state: "Closed", absorbedBy: 136 },
  97: { title: "Look up a PIN code and its district", state: "Merged" },
  98: { title: "Check overlapping courier remittances", state: "Closed", absorbedBy: 136 },
  99: { title: "Separate buyer signals from noise", state: "Closed", absorbedBy: 136 },
  100: { title: "Recover interrupted saves", state: "Closed", absorbedBy: 136 },
  101: { title: "Score agents on 20 owner questions", state: "Closed", absorbedBy: 136 },
  102: { title: "Receive stock by colourway", state: "Closed", absorbedBy: 136 },
  103: { title: "Faster catalogue search", state: "Closed", absorbedBy: 136 },
  104: { title: "Verify a cap match against reference photos", state: "Closed", absorbedBy: 136 },
  106: { title: "Staging walkthrough", state: "Closed", absorbedBy: 136 },
  107: { title: "Test storefront changes in a local preview", state: "Draft" },
  108: { title: "Verify storefront variants", state: "Draft" },
  109: { title: "Capture and compare competitor listings", state: "Closed", absorbedBy: 136 },
  110: { title: "Combine merchant pilot changes", state: "Closed", absorbedBy: 136 },
  111: { title: "Restore catalogue photos", state: "Merged" },
  112: { title: "Confirm Shopify variant mappings", state: "Closed", absorbedBy: 136 },
  113: { title: "Storage audit and guard", state: "Merged" },
  114: { title: "Correct the supplier return date", state: "Closed", absorbedBy: 136 },
  115: { title: "Cap photo attribute study", state: "Closed", absorbedBy: 136 },
  116: { title: "Explore Threadflo from goals to steps", state: "Closed", absorbedBy: 136 },
  117: { title: "Load the full purchase catalogue", state: "Merged" },
  118: { title: "Send hand-written and evidence folders to review", state: "Merged" },
  119: { title: "Offline storefront reasoning study", state: "Draft" },
  120: { title: "Storefront structured evidence", state: "Draft" },
  123: { title: "Hand Shopify sync observations to variant review", state: "Closed", absorbedBy: 136 },
  124: { title: "Consolidate and test the pilot candidate", state: "Closed", absorbedBy: 136 },
  125: { title: "Answer merchant questions from records and outside evidence", state: "Closed", absorbedBy: 136 },
  126: { title: "Check storefront answers against their evidence", state: "Draft" },
  127: { title: "Check business dates and concurrent posting", state: "Closed", absorbedBy: 136 },
  128: { title: "Verify storefront claims and preview fit", state: "Draft" },
  129: { title: "Proactive storefront catalogue review", state: "Draft" },
  132: { title: "Host the Control Room ledger on Postgres", state: "Closed" },
  133: { title: "One shared HQ for both founders", state: "Closed", absorbedBy: 136 },
  136: { title: "Release the consolidated pilot to main", state: "Merged" },
  137: { title: "Gate Stock and Orders pilots, evaluate Cash", state: "Draft" },
  139: { title: "One founder HQ: Today, Map and Work", state: "Merged" },
  140: { title: "HQ worker queue and the Mac app", state: "Merged" },
  142: { title: "Connection Health and Books Posting agents", state: "Draft" },
  143: { title: "Export Format and Mapping & Linking agents", state: "Draft" },
  144: { title: "Help with one pasted customer message", state: "Draft" },
  145: { title: "Release Steward and Stack Librarian", state: "Draft" },
  146: { title: "Evaluation Steward and Findings Triage", state: "Draft" },
  147: { title: "Handoff Worker and Brain Keeper", state: "Draft" },
  148: { title: "Safety tests for merchant finance answers", state: "Draft" },
  150: { title: "Cap vision experiments on main", state: "Merged" },
  151: { title: "Competitor V4 live collection", state: "Draft" },
  152: { title: "Listing Studio draft listings", state: "Draft" },
  153: { title: "Wholesale catalogue and buyer follow-up", state: "Draft" },
  154: { title: "Festive planner and karigar planner", state: "Draft" },
  155: { title: "GSTR-1 draft for accountant review", state: "Draft" },
  156: { title: "Returns insight and costing & pricing", state: "Draft" },
  157: { title: "New-merchant import proposal", state: "Draft" },
  158: { title: "RTO risk, alterations and COD calendar", state: "Open" },
  159: { title: "Agent handoffs and morning summary", state: "Open" },
  160: { title: "Connect Zoho, Meta Ads, Tally, Shopify and Razorpay", state: "Merged" },
  161: { title: "HQ read-only checks and notifications", state: "Open" },
  162: { title: "Offline notes and reconnect reminders", state: "Merged" },
} satisfies Record<number, PullRecord>;

export type PullNumber = keyof typeof pullRequests;
const records: Record<number, PullRecord> = pullRequests;

export function pullRecord(number: number): PullRecord | undefined {
  return Object.hasOwn(records, number) ? records[number] : undefined;
}

/** "#96 closed, on main through #136", "#151 draft" or "#160 merged". */
export function describePull(number: number) {
  const pull = pullRecord(number);
  if (!pull) throw new Error("Unrecorded pull request #" + number);
  return "#" + number + " " + (pull.absorbedBy ? "closed, on main through #" + pull.absorbedBy : pull.state.toLowerCase());
}
