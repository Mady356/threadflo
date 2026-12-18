// Read-only editorial review. These suggestions never enter an approved assessment.
const repo = "https://github.com/Mady356/threadflo/blob/";
const map = repo + "a69a5265275280f251081154ece3102f385a956f/";
const candidate = repo + "8e2c76fa6f08dac70f162430c4d07a3e70c59009/";
const upstream = repo + "88f6d200663423ef30e042cc20a93e85b324ec61/docs/release/staging-reconcile/";
const parity = map + "docs/implementation/2026-11-27-v3/parity/verification.md#L";
const limits = candidate + "docs/release/unified-integration/README.md#L43";
const lookup = candidate + "lib/server/purchase-home-search.ts#L8-L22";
const calendar = candidate + "lib/threadflo/accounting-date.ts#L2-L5";
const calendarTrial = repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/scripts/business-calendar-device-tests.ts";
const variants = upstream + "variants/reconciliation.json#L29-L47";

export type PurchaseAudit = {
  score: 2 | 3;
  headline: string;
  observed: string;
  requirement: string;
  gap: string;
  action: string;
  sources: [string, string][];
};

const findings: Record<string, PurchaseAudit> = {
  purchase: {
    score: 3,
    headline: "Two gaps in supplier returns",
    observed: "A local test received 16 pieces, added four later and returned two against one invoice. The original ₹9,240 bill stayed intact.",
    requirement: "Keep the invoice, physical stock and supplier balance traceable through every receipt and return.",
    gap: "A shared item code found neither invoice in a browser fixture. A device set to UTC also defaulted to yesterday just after midnight in India. The separate #127 fix passed 397 calendar checks.",
    action: "Fix original invoice lookup first. Then verify the India business date on two devices. Repeat the 16 + 4 receipt and two-piece return on the same build. Reconcile 18 pieces, one bill and one credit after retry.",
    sources: [["20-piece test", parity + "186"], ["Screen registry", map + "docs/implementation/2026-11-27-v3/parity/state-registry.json"], ["Search filter", lookup], ["Date default", calendar], ["Separate fix · #127", calendarTrial], ["#124 release gaps", limits]],
  },
  newpurchase: {
    score: 3,
    headline: "One invoice across two deliveries",
    observed: "The 20-piece test preserved the supplier bill and original barcodes when the last four pieces arrived. The local source test also matched supplier and item defaults across both data sources.",
    requirement: "The later receiving design lets staff record what arrived and leave the balance on the original purchase.",
    gap: "The earlier Brain rule specifies one receipt. The November 20 direction and later Figma screens support partial delivery. The exact two-delivery example still needs a connected check.",
    action: "Test one 30-piece invoice with 28 received. Save a draft, confirm, reopen and receive the last two. Verify zero stock from the draft, 28 then 30 available and one unchanged supplier bill.",
    sources: [["Receipt history", parity + "341"], ["Source tests", map + "scripts/purchase-source-tests.ts"], ["#124 release gaps", limits]],
  },
  capture: {
    score: 2,
    headline: "PDF recovery has stronger evidence than camera recovery",
    observed: "An authenticated local test retained the typed reference and original PDF after reload. The photo sequence test skipped saved and queued images.",
    requirement: "Staff can scan, upload or type an invoice and return to the original document to check it.",
    gap: "These checks do not measure recognition accuracy or show that a phone photo survives a network interruption.",
    action: "On a test phone, interrupt the second page of a synthetic invoice. Resume manually and reopen the draft. Compare both files and the typed reference, then verify that no stock or payable was posted.",
    sources: [["Manual entry", parity + "91"], ["Photo sequence", map + "scripts/purchase-photo-sequence-tests.ts"], ["Capture study", map + "docs/release/ai-pilot-acceptance/invoice.md#L13"]],
  },
  review: {
    score: 3,
    headline: "Changing a size requires another check",
    observed: "Local review split 12 pieces into eight M and four L. A size change required receipt confirmation again. A missing HSN stopped confirmation.",
    requirement: "Staff review suggested matches, item codes, quantities and tax before posting. A suggestion must never merge two designs on its own.",
    gap: "The size and tax checks do not prove that correcting a mixed-rate bill preserves the right supplier and totals.",
    action: "Use the same article code with two suppliers, two tax rates and a discount. Edit the size split and verify the supplier, HSN, subtotal, tax and final bill against the source before confirmation.",
    sources: [["Size and HSN tests", parity + "93-L94"], ["Match logic", map + "lib/threadflo/purchase-matching.ts"], ["Supplier checks", map + "scripts/purchase-source-tests.ts"]],
  },
  receive: {
    score: 3,
    headline: "The last four caps reached the right colour",
    observed: "The #114 fixture received six Olive and six Rust, then four more Olive. Stock and movements both ended at 10 Olive and 6 Rust. The earlier design-level movement warning predates that fix.",
    requirement: "Record actual quantities by size and location. Keep missing units pending without changing the invoice.",
    gap: "The local 28-of-30 calculation and #114 database test cover different cases. A signed-in retry across two locations is still open on #124.",
    action: "Receive 28 of 30 with two L pending across two locations. Reopen, add the final two L and retry. Check each colour, size and location against Sales and the movement ledger. Expect 30 units and one liability.",
    sources: [["Colourway ledger", variants], ["Receipt rules", map + "lib/threadflo/purchase-receiving.ts#L80-L177"], ["#124 migration", candidate + "supabase/migrations/20261212090000_variant_inventory_reconciliation.sql"]],
  },
  confirm: {
    score: 3,
    headline: "Retry preserved one purchase",
    observed: "A lost server reply and a retry left one purchase and three pieces. The follow-up on #114 added a saved-operation check before retry.",
    requirement: "Confirm once. Staff must be able to distinguish a saved invoice from an unsent draft after reconnecting.",
    gap: "The consolidated candidate still needs the connected interruption run. A successful retry alone cannot show what staff saw.",
    action: "Drop the request before submission, then separately lose the reply after posting. Reload both drafts. Expect a safe retry for the first and the saved result for the second. Verify one purchase per case and no duplicate stock or payable.",
    sources: [["Lost reply", map + "docs/release/interruption-safety.md#L80-L81"], ["Recovery change", upstream + "README.md#L13"], ["#124 release gaps", limits]],
  },
  supplierreturn: {
    score: 2,
    headline: "Invoice lookup and date still need work",
    observed: "A local return credited ₹1,575 for three pieces once. Isolated SQL tests rejected reserved stock and cross-business requests and preserved the original posting.",
    requirement: "Select an eligible source invoice and return only its available goods. Use the shop’s business date and leave the original invoice intact.",
    gap: "A shared code missed both invoices in a fixture. The #124 form still uses the device date. The separate #127 fix needs a combined trial.",
    action: "Start with two eligible invoices sharing a code. Require an explicit choice, return one piece from each of two locations at 00:15 IST and retry. Verify the chosen invoice, both stock deductions, India date and exactly one credit.",
    sources: [["Three-piece return", parity + "90"], ["Safety tests", map + "scripts/purchase-return-safety-tests.ts"], ["Search filter", lookup], ["Date default", calendar], ["Separate fix · #127", calendarTrial]],
  },
  original: {
    score: 2,
    headline: "A shared item code found no invoices",
    observed: "In an isolated browser fixture, supplier search found both invoices and INV-11 found one. Scanning CAP-7, present on both invoices, found zero.",
    requirement: "DEC-022 requires scanning to narrow the choices. Staff must still select the original invoice.",
    gap: "Purchase Home sends the scan to a header search. It matches supplier, invoice, voucher or document ID. The response strips item lines. The separate barcode lookup is outside this path.",
    action: "Add a failing test with two eligible invoices sharing CAP-7, an exhausted invoice and another store. Resolve item and piece codes within the store before pagination. Show only eligible invoices, require a choice and prove that cancelling moves no stock.",
    sources: [["Scan handler", candidate + "components/threadflo/purchase-entry/PurchaseHome.tsx#L80-L85"], ["Search filter", lookup], ["Eligibility", candidate + "app/api/purchase-invoices/worklist/route.ts#L25-L38"], ["Barcode route", candidate + "app/api/purchase-invoices/return-origins/route.ts#L8-L27"]],
  },
  pieces: {
    score: 3,
    headline: "Stale selections left stock unchanged",
    observed: "A local test returned three specific pieces. The stale request moved no stock. Separate SQL checks refused reserved goods and goods committed to an open job.",
    requirement: "Only available pieces from the selected invoice can leave their actual locations.",
    gap: "The SQL guard checks do not exercise a phone camera or simultaneous edits to a two-location selection.",
    action: "Select one labelled piece in each location and reserve one in a second session. Confirm the stale selection. Require a clear refusal, zero partial movements and zero credit. Refresh and return only the eligible piece.",
    sources: [["Local selection", parity + "90"], ["Piece picker", map + "components/threadflo/retail/PurchaseReturnPiecePicker.tsx"], ["SQL checks", map + "scripts/purchase-return-safety-tests.ts"]],
  },
  returnreview: {
    score: 3,
    headline: "The date depends on the device",
    observed: "The ₹1,575 credit survived retry. At the same instant, 00:15 in India on 13 December, the form’s date helper returned 13 December in Kolkata and 12 December on UTC and Los Angeles devices. A separate #127 fix passed 397 calendar checks in four device zones.",
    requirement: "Show the stock change and supplier credit before posting. Preserve the original operation and date on retry.",
    gap: "The #114 calendar suite passed 78 checks across several actions. The form still supplies a device-local date. The resulting end-to-end posting on #124 is unverified.",
    action: "Verify the separate #127 fix on the combined candidate. Test UTC and Kolkata browsers before and after midnight. Preserve intentional backdates and the saved request on retry. Compare the document, stock and supplier statement.",
    sources: [["Form date", candidate + "components/threadflo/retail/PurchaseReturn.tsx#L472"], ["Date helper", calendar], ["Separate fix · #127", calendarTrial], ["Calendar tests", upstream + "checks/midnight.txt"], ["Credit test", parity + "90"]],
  },
  purchaserecords: {
    score: 3,
    headline: "Corrections stay linked to the original",
    observed: "Local checks reopened the original record, amount correction and supplier credit note without changing stock or linked events.",
    requirement: "A physical return changes inventory. An amount-only correction must leave quantities and piece identities intact.",
    gap: "The signed-in review does not settle the combined effect of an adjustment and a later two-location return on #124.",
    action: "Apply a value-only correction, return goods from two locations and attach the supplier note in a disposable shop. Reopen twice. Verify one linked credit, unchanged original bytes and stock movement only for the physical return.",
    sources: [["Record checks", parity + "92"], ["Credit calculation", map + "lib/threadflo/purchase-return-basis.ts#L88-L119"], ["#124 release gaps", limits]],
  },
};

export function purchaseAudit(id: string): PurchaseAudit | undefined {
  return Object.hasOwn(findings, id) ? findings[id] : undefined;
}

export const purchaseEvidence = Object.fromEntries(
  Object.entries(findings).map(([id, { score, observed, sources }]) =>
    [id, { score, observed, url: sources[0][1] }]),
);
