/**
 * Read-only review notes, 12 December 2026. Keys identify views in the map.
 * A proposed score describes the journey goal at this review, never the
 * component's published assessment. Never feed these numbers to a write,
 * progress bar, effective-score selector or engineering handoff.
 */
type Evidence = { observed: string; score?: number; url: string };

const repo = "https://github.com/Mady356/threadflo";
const revision = "77e51c3f26542bba969f604bb4eb616f11fb15a2";
const file = (path: string) => `${repo}/blob/${revision}/${path}`;
const review = (pr: number) => `${repo}/pull/${pr}`;
const historical = (line: number) =>
  file(`docs/implementation/2026-11-27-v3/parity/verification.md#L${line}`);
const merchantDay = (line: number) =>
  file(`docs/release/merchant-day/README.md#L${line}`);
const interruption = (line: number) =>
  file(`docs/release/interruption-safety.md#L${line}`);
const calendar =
  `${repo}/blob/88f6d200663423ef30e042cc20a93e85b324ec61/docs/release/staging-reconcile/README.md#L55`;

export const journeyEvidence: Record<string, Evidence> = {
  modules: {
    observed: "The staging team traced three test pieces through purchase, job work, sale and return. Stock and account balances agreed, but external accounting still needs a test company.",
    score: 3, url: review(106),
  },
  purchase: {
    observed: "A local buyer received 16 pieces, added four later and returned two against one invoice. Supplier returns still need a date check around midnight in India on the target release.",
    score: 3, url: historical(186),
  },
  newpurchase: {
    observed: "A local shop posted one invoice across two deliveries and kept the original amount owed. Check how a later delivery appears in each colourway’s history.",
    score: 3, url: historical(341),
  },
  capture: {
    observed: "A local buyer kept the PDF and invoice number after reloading a manual entry. Try the same recovery with a phone photo after a connection drops.",
    score: 2, url: historical(91),
  },
  review: {
    observed: "The local review split 12 items across two sizes and required confirmation after a size change. Check those corrections against a posted supplier invoice with mixed tax rates.",
    score: 3, url: historical(94),
  },
  receive: {
    observed: "The test shop received 10 Olive and 6 Rust caps. A later receipt can still put the movement under the design even when the units belong to the colourway.",
    score: 2, url: merchantDay(89),
  },
  confirm: {
    observed: "A lost reply and a retry left one local purchase and three pieces in stock. Staff still need a clear message when the first attempt may already have saved.",
    score: 3, url: interruption(81),
  },
  supplierreturn: {
    observed: "The staging baseline used the previous date for returns before 5:30 am in India. A separate fix passed simulated clock tests in PR #114 and still needs verification on the target release.",
    url: calendar,
  },
  original: {
    observed: "The earlier review covered invoice search and unavailable pieces. Check that a barcode shared by two purchases still requires an explicit choice.",
    url: historical(90),
  },
  pieces: {
    observed: "The local buyer returned three specific pieces and a stale request left stock unchanged. Repeat the selection using physical labels at two locations.",
    score: 3, url: historical(90),
  },
  returnreview: {
    observed: "A local return credited ₹1,575 for three pieces, and retrying preserved that credit. Check the supplier statement after the calendar fix.",
    score: 3, url: historical(90),
  },

  production: {
    observed: "A local count reconciled 29 purchased, six sold, one with a worker and 22 on hand across five completed jobs. Repeat the count after a partial receipt and correction on staging.",
    score: 3, url: interruption(74),
  },
  jobs: {
    observed: "A local shop issued work from two orders and traced the remaining piece to the worker after a partial return. Check the same job from a restricted staff account.",
    score: 3, url: historical(289),
  },
  issue: {
    observed: "Local staff restored drafts and retained source quantities, instructions and saved slips for one or two orders. Confirm that a worker can identify the handoff from a printed slip.",
    score: 3, url: historical(89),
  },
  follow: {
    observed: "A simulated WhatsApp reply marked work ready while physical receipt stayed with the shop. Check a late update when the same worker has several open jobs.",
    score: 2, url: file("docs/communications/README.md#L16"),
  },
  productionorders: {
    observed: "A signed-in local user made single, batch and stock plans without moving stock. Recheck a changed plan after one job has already started.",
    score: 3, url: historical(98),
  },
  customerwork: {
    observed: "A local test traced five finished pieces through a shared plan back to two customer orders. Verify a customer change after partial delivery.",
    score: 3, url: historical(291),
  },
  stockwork: {
    observed: "Creating a four-set stock plan left inventory untouched in the local test. Verify when all four finished sets become available for sale.",
    score: 2, url: historical(98),
  },
  transfers: {
    observed: "A local shop tracked exact pieces, partial arrivals and a discrepancy without adjusting stock. Repeat with two staff members working at different locations.",
    score: 3, url: historical(87),
  },
  dispatch: {
    observed: "Dispatching eight metres left 32 in the original godown and eight in transit. Try selling the disputed quantity before arrival on the target release.",
    score: 3, url: historical(242),
  },
  arrived: {
    observed: "A local database check followed partial and final arrivals, discrepancies and retries. Staff entered barcodes manually, so physical scanning still needs a check.",
    score: 3, url: historical(244),
  },
  jobreceive: {
    observed: "A local receipt kept ten output barcodes across two locations. Partial receipts and material-only returns still need the same check with a worker on staging.",
    score: 3, url: historical(88),
  },
  selectissue: {
    observed: "The receipt tests covered two independent issues with simulated data. Recheck both issue links when staff receive the work together on staging.",
    score: 2, url: historical(88),
  },
  reconcile: {
    observed: "Local tests kept a shortage open for review and counted nine accepted pieces separately from one on hold. Recheck the resulting worker balance after release from hold.",
    score: 3, url: file("docs/design-review/production-completion/test-results/production-regression.log#L5"),
  },

  sales: {
    observed: "A staging sale and return reconciled to ₹75 collected and ₹75 in store credit. Repeat a mixed order that needs both ready stock and production.",
    score: 3, url: review(106),
  },
  sell: {
    observed: "The local test shop sold three caps for ₹1,497 and returned one at its original price after the catalogue price changed. Verify the date on a sale just after midnight in India.",
    score: 3, url: merchantDay(57),
  },
  cart: {
    observed: "The local scanner flow required a stock choice, left the cart empty on cancel and saved one line after confirmation. Test real labels in a busy shop.",
    score: 3, url: file("docs/release/approved-barcode-scanner/operational-integration.md#L26"),
  },
  checkout: {
    observed: "Two competing local sales of the same last cap produced one confirmed sale. Check the invoice date around midnight before accepting the full checkout flow.",
    score: 3, url: interruption(65),
  },
  orders: {
    observed: "An earlier local run followed two Sales Orders through one production batch, two invoices and two handovers. Verify changes to a mixed order on the intended release.",
    score: 3, url: file("docs/sales-v2/test-results.md#L66"),
  },
  promise: {
    observed: "The earlier review opened custom Make and Source choices and linked production to the original demand. Recheck dates and custom instructions after staff edit a saved order.",
    score: 2, url: historical(74),
  },
  fulfil: {
    observed: "Local checks covered partial and combined fulfilment, invoicing and handover. Some cases used simulated data, so trace a partial handover on the current build.",
    score: 3, url: historical(78),
  },
  exchanges: {
    observed: "Local staff traced original pieces to refunds and store credit. Recheck the replacement invoice and any remaining amount owed in a full exchange.",
    score: 2, url: historical(102),
  },
  condition: {
    observed: "A signed-in local buyer selected the original piece and marked it for quality review. Verify that the Sales picker excludes it until staff release it.",
    score: 2, url: historical(100),
  },
  resolve: {
    observed: "The local run recorded a ₹1,050 refund and a separate ₹1,050 customer credit. Trace a replacement at a different price through final payment.",
    score: 2, url: historical(102),
  },

  more: {
    observed: "The local browser review covered the More menu, provider details, permissions and retry. Walk from a saved invoice to its supplier and stock changes on the same release.",
    score: 2, url: historical(112),
  },
  records: {
    observed: "The menu links Sales invoices, Purchase records and Production records. Verify that each link restores the right source after a correction.",
    url: file("components/threadflo/More.tsx#L19"),
  },
  salesrecords: {
    observed: "The local review followed two invoices and their three advances and exercised history recovery. Recheck how a partial return changes what the invoice list shows.",
    score: 3, url: historical(216),
  },
  purchaserecords: {
    observed: "Local staff reopened the original invoice, corrections and credit notes without changing stock or linked events. Repeat after a supplier return across locations.",
    score: 3, url: historical(92),
  },
  productionrecords: {
    observed: "The local reviewer reopened orders, issues and transfers and checked the source quantities in worker history. Verify the same links after changing branches.",
    score: 3, url: historical(68),
  },
  masters: {
    observed: "The earlier test kept item, customer and supplier imports after a fresh sign-in. Check that later edits preserve history across all five directories.",
    score: 2, url: file("docs/release/pilot-rc-5f509e81/merchant-customer-readiness-results.md#L10"),
  },
  items: {
    observed: "The local Items and Sales screens agreed on eight Olive and six Rust caps after a sale and return. Recheck older stock without a unique variant.",
    score: 3, url: merchantDay(50),
  },
  customers: {
    observed: "The local owner reopened a duplicate match, saved a note on the same customer and followed a transaction to its invoice. Verify the path after an exchange.",
    score: 3, url: historical(274),
  },
  employees: {
    observed: "The employee directory stores branch-specific roles. Check work history after a role change and verify app permissions separately.",
    url: file("scripts/integration/v3-employee-master.cjs#L1"),
  },
  workers: {
    observed: "A local worker account applied a ₹500 advance to a ₹1,200 job and retained the ₹700 receipt after a lost reply. Recheck after a job correction.",
    score: 3, url: historical(9),
  },
  suppliers: {
    observed: "The local owner edited tax details, reopened the saved supplier and found the existing record during duplicate review. Check the original purchase after a contact change.",
    score: 3, url: historical(210),
  },
  inventory: {
    observed: "The staging stock history, active inventory and Sales picker all showed three available pieces. Check a later colourway delivery and an in-transit transfer together.",
    score: 3, url: review(106),
  },
  locations: {
    observed: "Adding an empty godown and editing another location preserved stock and movement counts in a local test. Repeat with transfers in progress.",
    score: 3, url: historical(234),
  },
  movements: {
    observed: "The local test reconciled receipts, sales and returns by colourway. Later deliveries can still show a movement under the design even when the units sit under the colourway.",
    score: 2, url: merchantDay(89),
  },
  connections: {
    observed: "Staging opened Accounting and Bridge settings with zero paired computers. Confirm that a failed delivery remains visible while a connection is active.",
    score: 2, url: review(106),
  },
  accounting: {
    observed: "Four staging export events matched their documents. An external test company still needs to confirm its vouchers and balances.",
    score: 2, url: review(106),
  },
  device: {
    observed: "Staging reported zero paired computers successfully. Verify which computer owns the printer when two devices connect and one goes offline.",
    score: 2, url: review(106),
  },
  bridge: {
    observed: "The hosted check reached Bridge settings with no devices or connections. A full print and accounting delivery from a paired desktop remain open.",
    url: review(106),
  },
  printing: {
    observed: "The simulated desktop kept the selected labels and created one reprint job when two requests raced. Verify the physical output after a printer disconnect.",
    score: 2, url: historical(10),
  },
  sync: {
    observed: "A simulated provider exposed mapping issues and let staff retry the original job. Verify the resulting voucher in an external test company.",
    score: 2, url: historical(13),
  },

  agents: {
    observed: "Five roles have registered capabilities. Storefront has a separate draft, and WhatsApp follows its own communications workflow.",
    url: file("lib/intelligence/agent-roles.ts"),
  },
  whatsapp: {
    observed: "With a simulated provider, a worker’s message marked ten pieces ready without changing stock. Delivery through a real WhatsApp account remains unverified.",
    score: 2, url: file("docs/communications/README.md#L7"),
  },
  help: {
    observed: "Local staff copied a product reply and reopened its sources after reloading. Check an order question where the delivery date is uncertain.",
    score: 2, url: review(79),
  },
  stock: {
    observed: "Synthetic orders changed the available quantity and the monitor followed the outstanding demand. Replenishment advice still needs comparison with actual merchant outcomes.",
    score: 2, url: review(89),
  },
  ops: {
    observed: "The local monitor kept a shortage open until both lots had fresh evidence. Verify a real courier exception from first alert through physical delivery.",
    score: 2, url: review(90),
  },
  cash: {
    observed: "A synthetic settlement reopened when two batches claimed the same credit and closed after confirmation. Check the process against an authorised bank and courier export.",
    score: 2, url: review(92),
  },
  ads: {
    observed: "The advertising team tested a fictional cap with simulated providers. A merchant still needs to review a finished ad made with approved assets.",
    score: 2, url: review(84),
  },
  storefront: {
    observed: "The separate Storefront V2 draft passed only one of 24 new shopping tasks in independent review. It needs a stronger result before merchant use.",
    url: review(108),
  },
  tech: {
    observed: "The release review checked label lookup and invoice recovery on test data. Each capability still needs its own device or accuracy check.",
    url: file("docs/release/pilot-rc-5f509e81/merchant-customer-readiness-results.md#L13"),
  },
  invoice: {
    observed: "The local evaluation prepared 24 test documents and kept the original files through simulated failures. It did not measure field accuracy on real supplier photos.",
    score: 2, url: file("docs/release/ai-pilot-acceptance/invoice.md#L13"),
  },
  scanner: {
    observed: "Browser checks opened the scanned product or job in Production and required a stock choice in Sales. Physical labels and phone cameras still need a joint test.",
    score: 3, url: file("docs/release/approved-barcode-scanner/operational-integration.md#L25"),
  },
  vision: {
    observed: "A separate cap study in PR #115 evaluated 126 photos using AI reviewers. It leaves real merchant accuracy and same-design matching open.",
    url: review(115),
  },
  match: {
    observed: "The matching report uses scripted examples. Measure missed matches and false matches on independently labelled pairs of cap photos.",
    url: file("docs/vision/JEV_DESIGN_MATCH_EXPERIMENT.md#L49"),
  },
  attributes: {
    observed: "In the separate cap study, 147 of 266 suggestions agreed with AI reviewers on 13 held-out photos. Human reviewers still need to judge the suggestions on merchant photos.",
    url: review(115),
  },
};
