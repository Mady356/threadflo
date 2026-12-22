import { GRAPH_NODES } from "./graph";
import { HQ_BRANCH_REVISION, JOURNEYS, journeyByComponent, journeyReferences, SOURCE_REVISION } from "./journeys";
import { describePull, PULLS_CHECKED_ON } from "./pull-requests";

export const ROOT_ID = "infra:threadflo";
export type AtlasEntry = {
  parent: string | null;
  name: string;
  overview: string;
  goal: string | null;
  proof: string;
  next: string;
  proposed?: boolean;
  frames: string[];
  families: number[];
  sources: { label: string; href: string }[];
  criteria: string[];
  /** What a review recorded about a live connection. Absent means nobody has checked. */
  connection?: [string, string][];
};

// These are point-in-time observations of the reviewed branch. A link to a test
// is never an assertion that the test ran. Scores come from approved decisions.
const repository = "https://github.com/Mady356/threadflo/";
const revision = "dab365e510e003792f8e2c82ec5155ea187d8793";
const reviewed = repository + "blob/" + revision + "/";
const source = (label: string, href: string) => ({ label, href });

type Review = Omit<AtlasEntry, "proposed" | "families" | "frames"> &
  Partial<Pick<AtlasEntry, "families" | "frames">>;

// One canonical breadcrumb per item. Product relationships, permissions and
// session membership are independent of these navigation parents. Frame IDs
// refer to exact designs. Families index the ordered V3 state inventory.
const reviews: Record<string, Review> = {
  [ROOT_ID]: {
    parent: null, name: "Threadflo",
    overview: "Follow a piece from purchase through job work, stock and sale. Open any part of that journey to see what has been demonstrated and what still needs work.",
    goal: "Let staff record work as it happens, trace every piece, and help owners run the shop from those same records.",
    proof: "In a hosted synthetic walkthrough, three pieces were received, one went through production, one sold and one came back. The final count matched the Sales picker.",
    next: "Prove that each document also reaches a test accounting company and that the balances agree.",
    criteria: [
      "Follow a piece from its supplier through job work, stock, sale and return.",
      "Reconcile stock, customer credit and the amount due to the supplier.",
      "Match accounting entries to their source documents.",
    ],
    frames: ["2965:33119", "2965:33292"],
    sources: [
      source("More menu", reviewed + "components/threadflo/More.tsx"),
      source("Product purpose", reviewed + "PRODUCT.md#L17-L25"),
      source("Staging walkthrough", repository + "pull/106"),
    ],
  },
  "module:purchase": {
    parent: ROOT_ID, name: "Purchase",
    overview: "A supplier invoice becomes a record of what arrived, where it went and what the shop owes. Returns stay linked to that original invoice.",
    goal: "Record supplier purchases and returns.",
    proof: "A synthetic purchase added stock that staff could find in Sales. A later staging check reconciled three pieces and ₹126 due to the supplier.",
    next: "Check the date on a supplier return just after midnight in India, then reconcile the stock and supplier balance.",
    frames: ["2931:22227"], families: [0, 1, 2, 3, 4, 5, 6],
    criteria: [
      "A posted invoice adds only the goods received.",
      "Staff can reopen the original record and inspect any corrections.",
      "A return updates both stock and the supplier balance once.",
    ],
    sources: [
      source("Hosted walkthrough · #106", repository + "pull/106"),
      source("Return date finding · #114", repository + "blob/1ef9a07fd1bd7e5367de076c1f0ea32b3a774426/docs/release/staging-reconcile/README.md#L54-L55"),
    ],
  },
  "module:inventory": {
    parent: ROOT_ID, name: "Inventory",
    overview: "Find each item and see where the available stock sits.",
    goal: "Track pieces, quantities and availability.",
    proof: "Three pieces agreed across the stock history, active inventory and Sales picker in the staging exercise.",
    next: "Trace colour, size and location through a transfer and a return on the same release.",
    frames: ["2965:38324", "2941:24015"], families: [26, 11],
    criteria: [
      "The stock history agrees with the Sales picker.",
      "Reservations and transfers never count a piece twice.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "module:production": {
    parent: ROOT_ID, name: "Production",
    overview: "Issue work to a karigar and follow the pieces back.",
    goal: "Track every piece from issue to receipt and reconcile its movement.",
    proof: "A synthetic issue and receipt survived the staging update. The graph flags missing failure and retry measurements for workspace actions.",
    next: "Reconcile a correction after receipt and check what the worker and owner each see.",
    frames: ["2940:22547", "2940:22772"], families: [7, 8, 9, 10, 12],
    criteria: [
      "Every piece issued has a job and worker.",
      "Receipts, corrections and outstanding quantities reconcile to the issue.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "module:sales": {
    parent: ROOT_ID, name: "Sales",
    overview: "Take an order, issue an invoice or bring a sale back.",
    goal: "Record sales, returns and exchanges.",
    proof: "The staging exercise matched the synthetic sale and its return to ₹75 in spendable credit. Sales Orders have separate evidence.",
    next: "Trace one customer order through Production, fulfilment and collection.",
    frames: ["2956:26634", "2956:27661"], families: [13, 14, 15, 16, 17, 18],
    criteria: [
      "Each invoice reconciles with its payment and stock movement.",
      "Returns preserve a traceable credit balance.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "module:masters": {
    parent: ROOT_ID, name: "Masters",
    overview: "Keep products, suppliers, staff and customer records consistent.",
    goal: "Maintain the product and party records.",
    proof: "The staging run reported supplier and customer import. Catalogue operations still have a measurement gap in the graph.",
    next: "Confirm a product retains its identity and price history after an import and edit.",
    frames: ["2965:34130", "2965:34548"], families: [20, 21, 22, 23, 24],
    criteria: [
      "A product keeps its identity across edits.",
      "Each transaction can be traced to its original party.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "module:vision": {
    parent: ROOT_ID, name: "Vision",
    overview: "Read invoices and compare product photos.",
    goal: "Capture visual evidence for a design.",
    proof: "The release matrix describes supervised checks. A separate draft covers cap attributes. Extraction and visual matching have different success criteria.",
    next: "Review labelled examples, including similar designs that must stay distinct. Track errors separately for each task.",
    frames: ["2873:90094"], families: [1],
    criteria: [
      "Each suggestion can be checked against the original photo.",
      "Measure extraction, matching and classification errors separately.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #115", repository + "pull/115"),
    ],
  },
  "module:intelligence": {
    parent: ROOT_ID, name: "Intelligence",
    overview: "Turn shop records into answers the owner can check.",
    goal: "Explore what the business data can explain.",
    proof: "Two insight rules are marked disabled. The graph still calls for a reviewed end-to-end profile trace.",
    next: "Trace one stock answer to source rows and show where missing inputs change the answer.",
    criteria: [
      "Owners can inspect the source of each explanation.",
      "Unknown information is shown as missing.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #101", repository + "pull/101"),
    ],
  },
  "module:bridge": {
    parent: ROOT_ID, name: "Bridge",
    overview: "Connect a shop computer, printer or accounting system.",
    goal: "Connect incoming and outgoing records.",
    proof: "The staging check found no paired computers or connections there. The desktop preview leaves native setup disabled.",
    next: "Pair a test device and confirm a retry produces only one job.",
    frames: ["2973:98493", "2973:98739"], families: [29, 30, 31, 32, 33],
    criteria: [
      "A retry delivers only one print or sync job.",
      "Staff can see and recover failed jobs.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "module:accounting": {
    parent: ROOT_ID, name: "Accounting",
    overview: "Follow a transaction from its source document into the books.",
    goal: "Review accounting records and exports.",
    proof: "Four operational export events matched documents. The test company was not configured.",
    next: "Post to a designated test company and compare vouchers, debits, credits and trial balance.",
    frames: ["2965:33920"], families: [27],
    criteria: [
      "Each voucher links back to an approved document.",
      "Debits and credits reconcile with the test company.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "module:observability": {
    parent: ROOT_ID, name: "Observability",
    overview: "See failures and follow a support report to its source.",
    goal: "Review errors, signals and support issues.",
    proof: "Diagnostics and support paths exist. The graph records gaps in catalogue, job workspace and insight engagement signals.",
    next: "Reproduce one failure, link it to a fix and show a successful retry with the same context.",
    criteria: [
      "Support can identify a failed operation.",
      "A successful retry remains linked to the failure.",
    ],
    sources: [
      source("Release scope", reviewed + "docs/release/founder-staging/README.md"),
      source("Review PR #106", repository + "pull/106"),
    ],
  },
  "agent:order-operations": {
    parent: ROOT_ID, name: "Order Operations",
    overview: "Help staff identify and resolve an order exception.",
    goal: "Flag order exceptions and guide staff to the right follow-up.",
    proof: "The agent's profile, server code and three migrations are on main (#90 through #136) with local tests. A hosted order exception has not been verified. The pilot switch is draft #137.",
    next: "Trace one hosted exception from the source order to its resolution.",
    criteria: [
      "A flagged order explains what changed and links to the right record.",
      "Staff can resolve the issue and see the alert clear.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L78"),
    ],
  },
  "agent:product-stock": {
    parent: ROOT_ID, name: "Product & Stock",
    overview: "Help staff decide what to buy using verified stock and demand.",
    goal: "Help staff verify stock availability and review purchase recommendations.",
    proof: "The agent's forecasting, worker and three migrations are on main (#85, #87 and #89 through #136) with local tests. A complete buying recommendation still needs comparison with stock and expected deliveries. The pilot switch is draft #137.",
    next: "Prove one recommendation with current reservations and incoming supply.",
    criteria: [
      "Available quantities account for current reservations.",
      "A recommendation explains how incoming stock changes the amount to buy.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L80"),
    ],
  },
  "agent:advertising": {
    parent: ROOT_ID, name: "Advertising",
    overview: "Prepare a usable campaign grounded in verified product details.",
    goal: "Help staff review creative and prepare campaigns.",
    proof: "The creative pipeline, ad research and a read-only Meta Ads connection are on main (#81, #83 and #84 through #136, and #160). Phase 4 used a fictional product. A staff-reviewed campaign still needs evidence from the product and creative review.",
    next: "Review the claims and assets for a single product before publication.",
    criteria: [
      "Each claim links to a verified product detail.",
      "Staff can review the draft and its assets before publication.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L82"),
    ],
  },
  "agent:customer-assistance": {
    parent: ROOT_ID, name: "Customer Assistance",
    overview: "Help staff answer a customer with evidence from the right product or order.",
    goal: "Help staff answer questions using product evidence.",
    proof: "Customer replies from reviewed product evidence are on main (#79 through #136) with local tests. A staff answer still needs a trace back to the product record. Help with one pasted message is draft #144.",
    next: "Compare a staff answer with the underlying order, product and stock records.",
    criteria: [
      "An answer refers to the correct product or order.",
      "When evidence is missing, staff see what they still need to check.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L84"),
    ],
  },
  "agent:cash-reconciliation": {
    parent: ROOT_ID, name: "Cash & Reconciliation",
    overview: "Follow collections, settlement differences and unresolved amounts.",
    goal: "Explain where each payment went and which differences still need action.",
    proof: "The reconciliation endpoint, COD payout and settlement engines are on main (#91, #92 and #98 through #136) with tests. A documented settlement difference still needs a walkthrough. Drafts #137, #148 and #158 extend it.",
    next: "Review one settlement difference against a labelled statement.",
    criteria: [
      "A discrepancy identifies its settlement and amount.",
      "Outstanding amounts reconcile with the source statement.",
    ],
    sources: [
      source("Reconciliation draft", repository + "pull/92"),
    ],
  },
  "agent:storefront-conversion": {
    parent: ROOT_ID, name: "Storefront & Conversion",
    overview: "Investigate where a customer struggles to complete a shopping task.",
    goal: "Explain a specific shopping obstacle with evidence the merchant can review.",
    proof: "Company direction and a stack of storefront drafts (#107 to #129) describe this agent. The stack branches from 10 December, more than 400 commits behind main, and needs a rebase. Main has no storefront workflow.",
    next: "Follow a proposed fix through a measured task on an approved storefront.",
    criteria: [
      "A shopping obstacle has a reproducible example.",
      "An approved comparison measures whether a proposed fix helps.",
    ],
    sources: [
      source("Storefront draft", repository + "pull/108"),
    ],
  },
  "model:visual-matching": {
    parent: ROOT_ID, name: "Visual matching",
    overview: "Connect photographs that show the same design even when the camera angle or background changes.",
    goal: "Recognize the same cap design across new product photos.",
    proof: "The cap vision experiments and their scripts reached main through #150. Exploratory checks do not verify the 27-pair benchmark.",
    next: "Review the labelled pairs and separate mistaken matches from missed ones.",
    criteria: [
      "The review includes the full set of 27 labelled pairs.",
      "Mistaken matches and missed matches are recorded separately.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L86"),
      source("Vision architecture", "https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=15-102"),
      source("Separate classification draft", repository + "pull/115"),
    ],
  },
  "model:internal-intelligence": {
    parent: ROOT_ID, name: "Internal intelligence",
    overview: "Bring together purchases, stock and sales to explain what happened to a particular product.",
    goal: "Explain business outcomes through profiles traceable to their source records.",
    proof: "The capability registry, insight rules and report calculator named in the two-track architecture are on main with tests. An end-to-end profile trace has not been reviewed.",
    next: "Trace one product profile to its sources and preserve what is unknown.",
    criteria: [
      "A conclusion links to its source records.",
      "Missing evidence remains visible in the profile.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L88"),
      source("Intelligence architecture", "https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=10-217"),
    ],
  },
  "model:invoice-extraction": {
    parent: ROOT_ID, name: "Invoice extraction",
    overview: "Read the supplier, amounts and items from an uploaded document.",
    goal: "Extract invoice details accurately and surface uncertain fields for human review.",
    proof: "Each result records its provider, model, schema and prompt version. Accuracy on difficult invoices still needs a labelled comparison.",
    next: "Compare extracted quantities, taxes and totals against manually checked invoices from multiple suppliers.",
    frames: ["2873:90604", "2877:59078"], families: [],
    criteria: [
      "Supplier, quantity, tax and total match a reviewed source document.",
      "Uncertain fields stay visible until a person reviews them.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L174")],
  },
  "model:garment-attributes": {
    parent: ROOT_ID, name: "Garment attributes",
    overview: "Identify visible attributes of a garment from its photos.",
    goal: "Identify the right attributes across different lighting, angles and closely related designs.",
    proof: "The reviewed code tracks candidate versions, fixed datasets and approvals. Those records alone give no accuracy estimate.",
    next: "Compare predictions with labelled examples and report errors by attribute and lighting.",
    criteria: [
      "Compare each predicted attribute against independent labels.",
      "Review errors across lighting and angles for the same garment.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L177")],
  },
  "workflow:purchase.invoice-capture": {
    parent: "module:purchase", name: "Capture an invoice",
    overview: "Photograph or upload a supplier invoice and review what the system reads.",
    goal: "Keep the original invoice available and let staff correct every uncertain field before posting.",
    proof: "The November review included upload recovery and interruptions. Live provider quality requires a separate check.",
    next: "Try a multi-page invoice with one unreadable line and recover from an interruption.",
    frames: ["2873:90298", "2873:90604"], families: [1],
    criteria: [
      "Reopen the original document after a failed upload.",
      "Review low-confidence quantities before anything posts.",
    ],
    sources: [source("Vision and OCR release scope", reviewed + "docs/release/founder-staging/README.md")],
  },
  "workflow:purchase.review": {
    parent: "module:purchase", name: "Review a purchase",
    overview: "Match the supplier and items, check quantities and correct taxes.",
    goal: "Let staff catch a duplicate or a wrong quantity before anything changes in stock.",
    proof: "The design set includes manual entry, scanned items, tax validation and a possible duplicate.",
    next: "Verify the duplicate warning against a previously posted invoice and preserve the draft on return.",
    frames: ["2931:22529", "2873:91258"], families: [2, 3],
    criteria: [
      "A duplicate invoice is visible before posting.",
      "Corrections to size, quantity and tax survive a round trip through review.",
    ],
    sources: [],
  },
  "workflow:purchase.inward": {
    parent: "module:purchase", name: "Receive stock",
    overview: "Record the items that actually arrived, by size and location.",
    goal: "Keep received and outstanding quantities consistent with the original supplier invoice.",
    proof: "A synthetic posted purchase reached inventory. The historical design run separately covered partial receipts.",
    next: "Reopen a partial delivery, complete it and show that no piece was added twice.",
    frames: ["2873:92645", "2873:92655", "2873:92178"], families: [4],
    criteria: [
      "The invoice keeps its original quantities.",
      "The shop can distinguish what arrived from what remains due.",
    ],
    sources: [
      source("Staging acceptance", repository + "pull/106"),
      source("Receiving logic", reviewed + "lib/threadflo/purchase-receiving.ts#L189-L198"),
    ],
  },
  "step:purchase.partial-receipt": {
    parent: "workflow:purchase.inward", name: "Partial receipt by size",
    overview: "An invoice lists 30 pieces. Staff receive 28 and leave two size L pieces outstanding.",
    goal: "Keep the original 30 on the invoice, add only 28 to stock and account for the final two exactly once.",
    proof: "The November review recorded 28 received and two pending. Later receipt of the balance needs separate evidence.",
    next: "Receive the last two after reopening the purchase. Retry the confirmation and check for duplicate movements.",
    frames: ["2873:92665", "2882:62664", "2947:26823"], families: [],
    criteria: [
      "The invoice retains all 30 pieces.",
      "Only 28 enter stock at first. Two size L pieces remain due.",
      "Receiving the balance twice still leaves 30 pieces in stock.",
    ],
    sources: [
      source("28 of 30 example", reviewed + "docs/implementation/2026-11-27-v3/parity/README.md#L179"),
      source("Receipt summary", reviewed + "lib/threadflo/purchase-receiving.ts#L189-L198"),
    ],
  },
  "entity:purchase": {
    parent: "module:purchase", name: "Purchase Records",
    overview: "Reopen invoices, trace corrections and find supplier credit notes.",
    goal: "Keep the original invoice and every correction understandable from one record.",
    proof: "The register lives in More. Its purchase detail also belongs in the Purchase story.",
    next: "Open a previously corrected invoice through both paths and confirm the same return and balance.",
    frames: ["2965:33476", "2947:26863", "2873:92016", "2965:39126", "2965:39205"], families: [5],
    criteria: [
      "The original and corrected values remain legible.",
      "The record links to each return and credit note.",
    ],
    sources: [source("Purchase register", reviewed + "app/more/purchases/page.tsx")],
  },
  "workflow:purchase.return": {
    parent: "module:purchase", name: "Purchase Returns",
    overview: "Choose the original invoice, select eligible goods and review the amount before confirming a return.",
    goal: "Return the right goods to the supplier once, with the right stock movement, date and balance.",
    proof: "The #114 database calendar checks passed. The form on #124 still defaults to the device calendar. In a local check, a UTC device showed the previous date at 00:15 IST.",
    next: "Repeat a supplier return just after midnight on the intended release. Check the invoice, stock and supplier account together.",
    frames: ["2873:92218", "2878:29218"], families: [6],
    criteria: [
      "The original invoice and eligible quantities are clear.",
      "Confirmation records the shop’s local business date.",
      "Stock, the return document and the supplier balance agree after a retry.",
    ],
    sources: [
      source("Return date test · #114", repository + "blob/1ef9a07fd1bd7e5367de076c1f0ea32b3a774426/docs/release/staging-reconcile/README.md#L54-L55"),
      source("Return handling", reviewed + "app/api/purchase-invoices/return-batch/route.ts#L216"),
    ],
  },
  "step:purchase.return-source": {
    parent: "workflow:purchase.return", name: "Find the original invoice",
    overview: "Scan a barcode or search recorded purchases.",
    goal: "When two invoices share a barcode, require staff to choose the original purchase before continuing.",
    proof: "Supplier and invoice searches worked in a fixture. A scan of the code shared by both invoices returned no choices.",
    next: "Use a barcode shared by two invoices, cancel the selection and confirm that stock is unchanged.",
    frames: ["2947:26521", "2947:26536", "2873:91896"], families: [],
    criteria: [
      "A shared barcode opens a choice of invoices.",
      "Cancelling changes no quantities.",
    ],
    sources: [],
  },
  "step:purchase.return-one": {
    parent: "workflow:purchase.return", name: "Return one piece",
    overview: "Select one eligible piece and check the resulting return document.",
    goal: "Reduce stock by one only after staff confirm the return.",
    proof: "The November evidence includes selection, review and a recorded return.",
    next: "Replay the confirmation after an interruption and verify one movement and one supplier adjustment.",
    frames: ["2878:29163", "2878:29218", "2878:29237"], families: [],
    criteria: [
      "Staff see the source invoice and amount before confirming.",
      "A retry leaves exactly one return and one stock movement.",
    ],
    sources: [
      source("Return safety tests", reviewed + "scripts/purchase-return-safety-tests.ts"),
      source("Reviewed states", reviewed + "docs/implementation/2026-11-27-v3/parity/README.md#L240"),
    ],
  },
  "step:purchase.return-two-locations": {
    parent: "workflow:purchase.return", name: "Return from two locations",
    overview: "One piece is in Main Godown and one in the Showroom. Both belong to the same original purchase.",
    goal: "Show both locations and the correct total before staff commit the return.",
    proof: "The historical example shows ₹1,000 of goods and ₹50 tax. Two pieces should leave stock only on confirmation.",
    next: "Check both locations, the original document and ₹1,050 in the supplier account after a retry.",
    frames: ["2873:92803", "2873:92844", "2873:92370"], families: [],
    criteria: [
      "The review shows one piece from Main Godown and one from the Showroom.",
      "The example totals ₹1,050 including ₹50 tax.",
      "Each location loses one piece, even if confirmation is retried.",
    ],
    sources: [
      source("Recorded return checks", reviewed + "docs/implementation/2026-11-27-v3/parity/README.md#L240-L259"),
      source("Batch return checks", reviewed + "scripts/purchase-return-batch-tests.ts"),
    ],
  },
  "step:purchase.return-unavailable": {
    parent: "workflow:purchase.return", name: "Unavailable pieces",
    overview: "Handle an item that is no longer eligible to return.",
    goal: "Prevent an unavailable piece from changing stock or the amount owed.",
    proof: "The historical review includes an unavailable selected piece.",
    next: "Move a piece after selection and verify that confirmation detects the change.",
    frames: ["2873:92232"], families: [],
    criteria: [
      "Staff can see why the piece is unavailable.",
      "Confirmation leaves the stock and account untouched.",
    ],
    sources: [source("Return checks", reviewed + "docs/implementation/2026-11-27-v3/parity/README.md#L240-L259")],
  },
  "step:purchase.return-credit": {
    parent: "workflow:purchase.return", name: "Link a supplier credit note",
    overview: "Attach the supplier document to the recorded return.",
    goal: "Preserve the source of the credit without creating an extra stock movement.",
    proof: "The design includes a contextual sheet, attachment and linked document.",
    next: "Verify that attaching the credit note twice cannot create a second financial adjustment.",
    frames: ["2873:92016", "2873:92065", "2873:92114"], families: [],
    criteria: [
      "The supplier document reopens from the return.",
      "Attaching it again creates no additional financial or stock entry.",
    ],
    sources: [],
  },
  "workflow:purchase.orders": {
    parent: "module:purchase", name: "Purchase Orders",
    overview: "Before a delivery arrives, staff could record what they asked the supplier to send. Each receipt would reduce the outstanding quantity.",
    goal: "Know what was ordered, what arrived and what is still due, without changing stock when the order is placed.",
    proof: "No supplier ordering flow surfaced in the reviewed routes or 595 design states. The supplier invoice flow starts later, when goods arrive.",
    next: "Decide whether staff need a supplier commitment before an invoice exists. Walk through ordering 30 pieces, receiving 28 and closing the remaining two.",
    criteria: [
      "Agree who can confirm a supplier commitment.",
      "Ordering changes no stock.",
      "A split delivery leaves the undelivered quantity visible until received or cancelled.",
    ],
    sources: [
      source("Product graph", reviewed + "lib/living-map/graph.ts"),
      source("Design inventory", reviewed + "docs/implementation/2026-11-27-v3/parity/figma-inventory.json"),
    ],
  },
  "step:purchase.order-create": {
    parent: "workflow:purchase.orders", name: "Create a supplier order",
    overview: "Proposed step before receipt.",
    goal: "Record the supplier, variants, quantities and promised date without adding stock.",
    proof: "The draft requires a supplier commitment. The reviewed branch has purchase entry and invoice records only.",
    next: "Decide who can confirm the order and how changes reach the supplier.",
    criteria: [
      "An order names the supplier, variants, quantities and promised date.",
      "Confirming it has no effect on stock.",
    ],
    sources: [source("Supplier order proposal", repository + "blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/lib/living-map/graph.ts#L134-L137")],
  },
  "step:purchase.order-match": {
    parent: "workflow:purchase.orders", name: "Match a delivery",
    overview: "Use the original order to review differences between expected and delivered items.",
    goal: "Match a receipt against an order and explain any difference.",
    proof: "The partial receipt example starts with an invoice. The link to an earlier order is proposed.",
    next: "Decide how split shipments and cancelled quantities affect the open order.",
    criteria: [
      "A receipt identifies the original supplier order.",
      "Staff can explain every remaining or cancelled quantity.",
    ],
    sources: [source("Adjacent receipt example", reviewed + "docs/implementation/2026-11-27-v3/parity/README.md#L179")],
  },
  "workflow:sales.orders": {
    parent: "module:sales", name: "Sales Orders",
    overview: "Track demand, fulfilment and any work required from Production.",
    goal: "Connect a customer promise to stock, work and fulfilment.",
    proof: "The repository contains an order page, API and tests. The 45 design states cover the intended experience. End-to-end fulfilment still needs a walkthrough.",
    next: "Map one accepted order through to fulfilment and link the evidence to a dedicated goal.",
    frames: ["2957:28163"], families: [15],
    criteria: [
      "A customer promise links to reserved stock or planned production.",
      "Fulfilment clears the outstanding quantity once.",
    ],
    sources: [
      source("Sales Orders code", reviewed + "app/sales/orders/page.tsx"),
      source("Workflow registry", reviewed + "lib/living-map/graph.ts"),
    ],
  },
  "workflow:production.orders": {
    parent: "module:production", name: "Production Orders",
    overview: "Plan work against the original demand.",
    goal: "Keep the source order and the planned work linked.",
    proof: "The repository tracks order progress. The November design review includes 11 states for planning work and reopening saved orders.",
    next: "Check how revised demand affects work that has already been issued.",
    frames: ["2940:24003", "2965:33537", "2967:39915"], families: [10],
    criteria: [
      "Each work plan identifies its source demand.",
      "Changes preserve already issued work.",
    ],
    sources: [],
  },
  "capability:stock-reservations": {
    parent: "module:sales", name: "Stock reservations",
    overview: "Hold items promised to a customer.",
    goal: "Keep reserved quantities out of the available count until fulfilment or release.",
    proof: "Reservations come from scoped sales records.",
    next: "Reserve a piece, cancel the order and verify the available count returns to its starting value.",
    criteria: [
      "Reserving one piece reduces the sellable quantity by one.",
      "Cancelling releases it once.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L90")],
  },
  "step:invoice.upload": {
    parent: "workflow:purchase.invoice-capture", name: "Add an invoice",
    overview: "Add a photo or file to the supplier invoice.",
    goal: "Keep a legible copy of every page before reading the invoice.",
    proof: "The November review includes upload and recovery screens. A live network interruption still needs a check.",
    next: "Retry a failed upload without duplicating the invoice.",
    frames: ["2873:90579", "2873:90611"], families: [],
    criteria: [
      "Staff can reopen all pages in their original order.",
      "A failed upload can resume without creating two copies.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L127")],
  },
  "step:invoice.processing": {
    parent: "workflow:purchase.invoice-capture", name: "Read invoice fields",
    overview: "Extract items and amounts from a document that staff can revisit.",
    goal: "Read each supplier line and flag uncertain details for review.",
    proof: "The extraction pipeline records its provider and version. Field accuracy still needs comparison with the original document.",
    next: "Compare a difficult invoice with the extracted quantities and prices.",
    frames: ["2873:90604"], families: [],
    criteria: [
      "Every amount can be checked against the image.",
      "A failed read keeps the original file available.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L130")],
  },
  "step:invoice.review": {
    parent: "workflow:purchase.invoice-capture", name: "Review the invoice",
    overview: "Read the extracted details beside the source document.",
    goal: "Let staff correct what was read before posting the purchase.",
    proof: "The reviewed designs include editable invoice details and corrections. A corrected field still needs to be traced through posting.",
    next: "Check a corrected size against both the photo and saved record.",
    frames: ["2877:59078", "2873:92600"], families: [],
    criteria: [
      "A correction survives reopening the draft.",
      "The posted purchase reflects the reviewed value.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L133")],
  },
  "workflow:production.job-issue": {
    parent: "module:production", name: "Issue job to karigar",
    overview: "Send material to a karigar and issue a work slip.",
    goal: "Give the worker the right pieces and keep a record of the handover.",
    proof: "A synthetic issue and receipt were included in the staging walkthrough. The worker’s physical handover still needs to be matched.",
    next: "Reconcile a job slip against the actual pieces sent.",
    frames: ["2940:22772", "2967:39848", "2965:39342"], families: [8],
    criteria: [
      "The slip names the worker and lists the pieces issued.",
      "The issued quantity agrees with stock movement.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L137"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:production.job-receive": {
    parent: "module:production", name: "Receive job output",
    overview: "Record the pieces and materials the worker brings back.",
    goal: "Account for the goods and materials that come back from a worker.",
    proof: "Staging included a synthetic receipt. Partial and material-only returns have their own design states.",
    next: "Verify the issue, receipt and closing balance together.",
    frames: ["2940:23104", "2967:39803"], families: [9],
    criteria: [
      "A partial receipt preserves outstanding work.",
      "Finished pieces and unused materials reconcile with the original issue.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L140"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:production.workspace": {
    parent: "module:production", name: "Production workspace commands",
    overview: "Review jobs, make amendments and track progress.",
    goal: "Preserve issued work and show staff what each amendment changed.",
    proof: "The workspace records job changes but lacks failure and retry counts.",
    next: "Change an order after issue and compare the original and revised work slips.",
    frames: ["2940:22547", "2941:25185"], families: [7, 12],
    criteria: [
      "An amendment keeps the original issue accessible.",
      "A second edit cannot silently overwrite a newer update.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L143")],
  },
  "workflow:sales.sale": {
    parent: "module:sales", name: "Post sale",
    overview: "Take payment and issue the customer’s invoice.",
    goal: "Issue the invoice and reduce sellable stock once.",
    proof: "One synthetic sale reduced inventory on staging. Retry behaviour still needs a separate check.",
    next: "Compare a retry with the original invoice and stock movement.",
    frames: ["2956:27661"], families: [14],
    criteria: [
      "Stock changes only for the confirmed pieces.",
      "A retry returns the same invoice without collecting twice.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L149"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:sales.return": {
    parent: "module:sales", name: "Post sales return",
    overview: "Accept returned items against a recorded sale and explain the credit.",
    goal: "Keep returned stock and store credit consistent.",
    proof: "The staging walkthrough reconciled one synthetic return and ₹75 of spendable credit.",
    next: "Trace a credit through to its next use.",
    frames: ["2959:29539", "2967:39261", "2967:39302", "2967:39374", "2967:39421", "2967:39460", "2967:39517", "2967:39557", "2967:39590"], families: [16],
    criteria: [
      "Each returned item links to its original sale.",
      "A credit can be used only up to its remaining balance.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L152"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:inventory.godown-transfer": {
    parent: "module:inventory", name: "Godown transfer",
    overview: "Move goods between the shop and storage locations.",
    goal: "Show where each piece went without duplicating stock.",
    proof: "The design set includes dispatch, arrival and exception cases. There is no completed transfer receipt linked to this page yet.",
    next: "Verify dispatch, in-transit and arrival quantities.",
    frames: ["2941:24015"], families: [11],
    criteria: [
      "The origin, destination and quantity are traceable.",
      "Goods in transit cannot count as available at two locations.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L157")],
  },
  "workflow:inventory.product-search": {
    parent: "module:inventory", name: "Product search",
    overview: "Find a product in the shop’s stock.",
    goal: "Show the correct size, colour and location for every result.",
    proof: "The staging Sales picker matched the stock count. The standalone search still needs its own check.",
    next: "Search for two variants of the same design and compare each result with movement history.",
    criteria: [
      "Search distinguishes sizes, colours and locations.",
      "The available count agrees with inventory.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L160"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:masters.settings": {
    parent: "module:masters", name: "Business settings",
    overview: "Open the business record or choose how items are named.",
    goal: "Keep the shop’s details and catalogue rules in one predictable place.",
    proof: "The settings page links to business details and item naming. The November review includes both flows.",
    next: "Confirm which settings a staff member can change and which require the owner.",
    criteria: ["Staff see only permitted settings.", "The owner can reopen and check a saved change."],
    frames: ["2965:38559"], families: [28],
    sources: [source("Settings page", reviewed + "app/more/settings/page.tsx")],
  },
  "step:masters.business": {
    parent: "workflow:masters.settings", name: "Business details",
    overview: "Review or edit details of the selected business.",
    goal: "Update the correct business without affecting another location or company.",
    proof: "The business details screen reads and saves a selected entity through the workspace API.",
    next: "Edit one synthetic business and compare its details with a second business after refreshing.",
    criteria: ["Saved fields survive refresh.", "Cancelling an edit preserves the original record."],
    frames: ["2965:38567", "2965:38577", "2965:38590", "2965:38606", "2965:38619", "2965:38629", "2965:38645", "2965:38660", "2965:38677", "2965:38698", "2965:38716", "2965:38733", "2965:38750", "2965:38765", "2965:38780", "2965:38797", "2965:38807", "2965:38817", "2965:38839", "2965:38860", "2965:38873"],
    sources: [source("Business details page", reviewed + "app/more/settings/business/page.tsx")],
  },
  "step:masters.naming": {
    parent: "workflow:masters.settings", name: "Codes and names",
    overview: "Choose fields and separators for item names, then look up codes.",
    goal: "Keep each catalogue item identifiable after a naming rule changes.",
    proof: "The item naming screen includes a code lookup and a way to save the chosen rule.",
    next: "Change one rule in a test shop and check old codes, new names and collisions.",
    criteria: ["New names match the chosen fields.", "An existing code still opens the right item."],
    frames: ["2965:38886", "2965:38896", "2965:38912", "2965:38928", "2965:38948", "2965:38971", "2965:38990", "2965:39007", "2965:39020", "2965:39035", "2965:39053", "2965:39073", "2965:39083", "2965:39103"],
    sources: [source("Naming rules page", reviewed + "app/more/naming-logic/page.tsx")],
  },
  "workflow:masters.item-catalogue": {
    parent: "module:masters", name: "Maintain item catalogue",
    overview: "Find and edit products, variants and naming rules.",
    goal: "Keep one identity for each product and variant.",
    proof: "The catalogue stores edits. Failure and retry counts for those edits are still missing.",
    next: "Trace one change across Item Master and Purchase.",
    frames: ["2965:34130"], families: [20],
    criteria: [
      "Two variants remain distinct after an edit.",
      "Earlier transactions still refer to the intended product.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L165")],
  },
  "workflow:vision.garment-analysis": {
    parent: "module:vision", name: "Garment image analysis",
    overview: "Analyse a garment photo for visible design details.",
    goal: "Give staff useful suggested attributes and make uncertain details easy to review.",
    proof: "The photo processing worker and its tests are linked in the repository. Quality still depends on the images.",
    next: "Run the same garment through several lighting conditions and inspect each mismatch.",
    criteria: [
      "Staff can compare each suggestion to the source photo.",
      "Uncertain attributes remain available for review.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L171")],
  },
  "workflow:intelligence.ask": {
    parent: "module:intelligence", name: "Ask",
    overview: "Ask about shop activity in everyday language.",
    goal: "Explain each answer using the same records that staff can inspect.",
    proof: "The question planner selects a bounded set of calculations. Answer accuracy needs an independent check.",
    next: "Ask about available stock and compare the answer with inventory and reservations.",
    criteria: [
      "A calculation agrees with the underlying transactions.",
      "Unsupported questions produce an explanation of what is missing.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L182")],
  },
  "workflow:intelligence.reports": {
    parent: "module:intelligence", name: "Reports",
    overview: "Open a report and export the same figures.",
    goal: "Keep report totals reproducible for a fixed date range.",
    proof: "Reports and CSV exports share a calculator and can retain a snapshot.",
    next: "Reopen a saved report after another sale and compare its export with the original.",
    criteria: [
      "Reopened totals agree with the saved snapshot.",
      "Exported rows reconcile with the displayed total.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L185")],
  },
  "workflow:intelligence.insight-evaluation": {
    parent: "module:intelligence", name: "Insight evaluation",
    overview: "Look for patterns that deserve the owner’s attention.",
    goal: "Show actionable findings only when the underlying records support them.",
    proof: "The repository runs enabled rules on a schedule tied to reads. Two rules remain disabled.",
    next: "Compare every enabled rule against examples just above and below its threshold.",
    criteria: [
      "Conditions qualify only when a rule is enabled and its inputs are present.",
      "A resolved condition clears on re-evaluation.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L188")],
  },
  "step:intelligence.insight-engagement": {
    parent: "workflow:intelligence.insight-evaluation", name: "Insight engagement",
    overview: "Follow what happens after a suggestion appears.",
    goal: "Distinguish a suggestion someone saw from one they opened or acted on.",
    proof: "Dismissal and snoozing are recorded. The cards still need to report display and open events.",
    next: "Show, open and dismiss one suggestion and reconcile all three events.",
    criteria: [
      "Showing a suggestion does not count as opening it.",
      "Repeated events for the same action are counted once.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L191")],
  },
  "capability:insight.jobs-overdue": {
    parent: "workflow:intelligence.insight-evaluation", name: "Overdue jobs insight",
    overview: "Find work still outstanding after the promised date.",
    goal: "Flag only overdue work that a worker still needs to return.",
    proof: "The rule checks the recorded due date and outstanding output.",
    next: "Compare a late partial return with a completed job on the same date.",
    criteria: [
      "A late job with outstanding pieces appears.",
      "A fully received job clears.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L195")],
  },
  "capability:insight.unsold-stock": {
    parent: "workflow:intelligence.insight-evaluation", name: "Unsold stock insight",
    overview: "Identify items held throughout the selected period.",
    goal: "Separate genuinely unsold stock from recent arrivals.",
    proof: "The rule looks for stock held for the full period without a sale.",
    next: "Compare a new arrival with an older unsold item.",
    criteria: [
      "Stock was available for the entire period.",
      "A sale during the period removes the item from this list.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L197")],
  },
  "capability:insight.slow-movers": {
    parent: "workflow:intelligence.insight-evaluation", name: "Slow movers insight",
    overview: "Spot products with very little demand.",
    goal: "Find slow-moving stock without mixing units of measure.",
    proof: "The rule looks for at least ten in stock and no more than two sold in sixty days.",
    next: "Test the quantity threshold and the first sale outside the sixty-day window.",
    criteria: [
      "Apply the stock and sales limits in the same unit.",
      "The first sale outside the window is excluded.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L199")],
  },
  "capability:insight.customer-balances": {
    parent: "workflow:intelligence.insight-evaluation", name: "Customer balances insight",
    overview: "Find customers who still have an outstanding balance.",
    goal: "Explain the amount due using invoices, credits and payments.",
    proof: "There is a balance rule in the repository. A settled example still needs review.",
    next: "Settle one test customer’s balance and confirm that the finding clears.",
    criteria: [
      "Invoices less payments and credits match the remaining amount.",
      "A settled customer clears from the list.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L201")],
  },
  "capability:insight.supplier-quality": {
    parent: "workflow:intelligence.insight-evaluation", name: "Supplier quality insight",
    overview: "Consider product quality across supplier deliveries.",
    goal: "Compare suppliers only when delivered and affected quantities are known.",
    proof: "The rule is disabled because the comparison quantities have not been validated.",
    next: "Agree which receipts and returns count before evaluating a sample.",
    criteria: [
      "Each affected piece links to the correct supplier delivery.",
      "Exclude comparisons with an unknown quantity received.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L203")],
  },
  "capability:insight.return-rate": {
    parent: "workflow:intelligence.insight-evaluation", name: "Return rate insight",
    overview: "Consider how often sold goods come back.",
    goal: "Compare returns against eligible sales over the same period.",
    proof: "The return rate rule is disabled pending validation.",
    next: "Decide how exchanges and late returns count, then check examples manually.",
    criteria: [
      "Every counted return has an eligible sale.",
      "The reporting period treats partial returns and exchanges consistently.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L205")],
  },
  "capability:action.purchase-delivery": {
    parent: "entity:proposal", name: "Purchase delivery correction",
    overview: "Review a proposed change to a delivery charge.",
    goal: "Apply exactly one approved correction and preserve the original record.",
    proof: "The repository includes an approval path and a transaction for correcting the charge.",
    next: "Reject one correction, approve another and confirm a retry only applies the approved change once.",
    criteria: [
      "Rejecting a proposal leaves the original charge unchanged.",
      "An approved correction changes the intended record once.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L207")],
  },
  "capability:action.production-due-date": {
    parent: "entity:proposal", name: "Production due-date change",
    overview: "Review a proposed revision to a job’s due date.",
    goal: "Update the intended job once after an authorised decision.",
    proof: "The change uses the Production revision command and its retry protection.",
    next: "Compare the original job, revised date and audit record after a retry.",
    criteria: [
      "Staff can review the old and new due dates.",
      "The history shows one authorised change after a retry.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L210")],
  },
  "workflow:bridge.erp-sync": {
    parent: "module:bridge", name: "Bridge ERP sync",
    overview: "Exchange operational records with desktop accounting software.",
    goal: "Deliver the intended documents exactly once and make failed attempts recoverable.",
    proof: "The Bridge assigns sync jobs to paired computers. No paired device was available during the staging check.",
    next: "Interrupt delivery to a test company and compare the retry with the source document.",
    frames: ["2973:98965", "2973:99298"], families: [31, 32],
    criteria: [
      "The receiving company is identifiable before delivery.",
      "A recovered job leaves a single matching document.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L215"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:bridge.printing": {
    parent: "module:bridge", name: "Bridge label printing",
    overview: "Send labels to a selected shop printer.",
    goal: "Deliver one print job to the right printer.",
    proof: "Print jobs record attempts. The staging check had no paired computer for a physical print test.",
    next: "Check that a retry cannot produce an accidental duplicate.",
    frames: ["2973:98739"], families: [30],
    criteria: [
      "A confirmed request identifies the intended printer.",
      "An interrupted job can be retried without an extra print.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L218"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "integration:accounting.sync": {
    parent: "module:accounting", name: "Accounting sync",
    overview: "Follow posted documents waiting for delivery to the books.",
    goal: "Make every document traceable from posting to a matching accounting entry.",
    proof: "Four staging events matched source documents. External delivery remained unverified.",
    next: "Reconcile the four test documents with vouchers in an isolated accounting company.",
    frames: ["2965:33920"], families: [27],
    criteria: [
      "Posted documents appear in the delivery history.",
      "A failed export remains recoverable without posting the original again.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L221"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "integration:zoho-books": {
    parent: "module:accounting", name: "Zoho Books",
    overview: "Send accounting documents to the selected Zoho Books company.",
    goal: "Keep accepted documents consistent with the connected books.",
    proof: "The integration exists in the repository. The staging check had no test company configured.",
    connection: [["Staging check", "No test company configured"]],
    next: "Read back a test voucher and reconcile amounts.",
    frames: ["2973:99298"], families: [32],
    criteria: [
      "The receiving company matches the intended account.",
      "Voucher lines and totals agree with the original document.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L224"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "workflow:observability.support-report": {
    parent: "module:observability", name: "Need help? report",
    overview: "Send the support team enough context to investigate a problem.",
    goal: "Keep the report attached to the correct business and incident.",
    proof: "The app submits support reports for internal review.",
    next: "Open a test report in support and compare the business and error context.",
    criteria: [
      "The report identifies the correct business and incident.",
      "Only authorised staff can review the details.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L228")],
  },
  "infra:ops-events": {
    parent: "module:observability", name: "Diagnostic events",
    overview: "Keep a record of errors and diagnostic signals.",
    goal: "Trace a failure without exposing sensitive business details.",
    proof: "The event system records diagnostics after the business transaction.",
    next: "Simulate a logging failure in a fixture and verify that a posted transaction remains intact.",
    criteria: [
      "A failed operation can be traced to a useful diagnostic.",
      "Recording a diagnostic failure cannot undo a completed transaction.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L231")],
  },
  "infra:operational-commit": {
    parent: "module:observability", name: "Operational commit boundary",
    overview: "Save related business changes together.",
    goal: "Keep each document and its stock changes consistent, including after retries.",
    proof: "The repository uses request keys and a mutation log to recognise repeated operations.",
    next: "Repeat a synthetic posting and count resulting documents and stock movements.",
    criteria: [
      "A retry creates only one source record.",
      "Quantities remain unchanged after an unsuccessful posting.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L234")],
  },
  "infra:background-workers": {
    parent: "module:observability", name: "Leased background workers",
    overview: "Run invoice and garment processing in the background.",
    goal: "Resume interrupted jobs without producing duplicate results.",
    proof: "Jobs use time-limited ownership records and regular check-ins.",
    next: "Interrupt a test worker mid-job and inspect the recovered result.",
    criteria: [
      "An interrupted job can resume under a new worker.",
      "Only the current worker can record the final result.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L237")],
  },
  "infra:supabase-auth": {
    parent: "module:observability", name: "Supabase auth and tenancy",
    overview: "Identify the signed-in user and the business they can access.",
    goal: "Keep each business’s information available only to authorised members.",
    proof: "Membership checks and database access policies are part of the repository.",
    next: "Verify that users in two isolated test businesses see only their own records.",
    criteria: [
      "An authorised member can open their business.",
      "The same account cannot access an unrelated business.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L239")],
  },
  "infra:intelligence-eval": {
    parent: "module:observability", name: "Intelligence planner evaluation",
    overview: "Check how the question planner chooses a calculation.",
    goal: "Catch regressions in supported questions and unsupported requests.",
    proof: "The repository includes fixture checks for the planner. Live model accuracy needs different evidence.",
    next: "Compare plans with expected operations on a held-out set of questions.",
    criteria: [
      "Each supported question selects the expected operation.",
      "Unsupported requests produce no invented result.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L241")],
  },
  "infra:vision-benchmark": {
    parent: "module:observability", name: "Vision benchmark",
    overview: "Measure image analysis against labelled examples.",
    goal: "Make image quality results comparable across model versions.",
    proof: "The repository includes benchmark tools. A reviewed result for each target task is still needed.",
    next: "Record the dataset version, model and errors for a reproducible comparison.",
    criteria: [
      "Reruns identify the exact model and labelled dataset.",
      "Results separate failure types for each task.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L243")],
  },
  "infra:outcome-assessments": {
    parent: "module:observability", name: "Outcome assessments",
    overview: "Track the result of a recommendation over time.",
    goal: "Distinguish a recorded improvement from evidence that the recommendation caused it.",
    proof: "The repository preserves versioned assessments with evidence grades.",
    next: "Compare an accepted recommendation with the actual change and later outcome.",
    criteria: [
      "Each assessment links to the recommendation version reviewed.",
      "The outcome explains what evidence supports attribution.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L245")],
  },
  "entity:sale": {
    parent: "module:sales", name: "Sale",
    overview: "Reopen a customer transaction and follow its payments.",
    goal: "Keep the invoice, payment history and returns linked.",
    proof: "Sales and connected visits have separate recorded entries.",
    next: "Trace a partial payment and refund back to the same invoice.",
    frames: ["2959:31143", "2965:33714", "2965:33764", "2965:33805", "2965:33846", "2965:33887", "2967:38849", "2967:38930", "2967:39028", "2967:39126", "2967:39216", "2967:39677", "2967:39720", "2967:39767", "2967:41471"], families: [17],
    criteria: [
      "Payment history reconciles with the outstanding amount.",
      "A refund remains linked to its original sale.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L252")],
  },
  "entity:production-job": {
    parent: "module:production", name: "Production job",
    overview: "Reopen a job and inspect its work history.",
    goal: "Explain the current job balance from issue, receipt and amendment records.",
    proof: "The repository stores jobs and a sequence of events.",
    next: "Rebuild one outstanding quantity from the job history.",
    criteria: [
      "The job history retains every issue and receipt.",
      "Outstanding pieces match the recorded movements.",
    ],
    frames: ["2965:33596", "2965:33664"],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L254")],
  },
  "entity:product": {
    parent: "module:masters", name: "Product / item",
    overview: "Review an item and its variants.",
    goal: "Keep product identity stable across corrections and sales.",
    proof: "Product and catalogue records have separate source definitions.",
    next: "Rename an item and follow it back to an earlier purchase.",
    criteria: [
      "An edit preserves the item identifier.",
      "Historical documents still resolve to the intended variant.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L256")],
  },
  "entity:inventory-movement": {
    parent: "module:inventory", name: "Inventory movement",
    overview: "Read the movement history for an item.",
    goal: "Explain every change in stock through its source transaction.",
    proof: "The staging walkthrough reconciled movements with the closing inventory.",
    next: "Trace a returned item back to the original sale and location.",
    criteria: [
      "Every movement identifies its source and location.",
      "Opening stock plus movements equals closing stock.",
    ],
    sources: [
      source("Component definition", reviewed + "lib/living-map/graph.ts#L258"),
      source("Staging walkthrough · #106", repository + "pull/106"),
    ],
  },
  "entity:invoice-document": {
    parent: "module:vision", name: "Invoice document and extraction",
    overview: "Reopen the invoice image and its extracted values.",
    goal: "Keep the original evidence linked to each extraction and correction.",
    proof: "The repository records documents, processing attempts and extractions.",
    next: "Compare a corrected quantity with the original image after reopening.",
    criteria: [
      "Each extraction can reopen its source pages.",
      "Staff can see what changed during correction.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L260")],
  },
  "entity:insight": {
    parent: "module:intelligence", name: "Intelligence insight",
    overview: "See when a condition appeared or returned.",
    goal: "Keep a separate history for each occurrence of a finding.",
    proof: "Each finding records its rule version and occurrence.",
    next: "Resolve a test condition and recreate it to check that its history is preserved.",
    criteria: [
      "Each finding records its rule version.",
      "A recurring condition preserves the earlier history.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L262")],
  },
  "entity:proposal": {
    parent: "module:intelligence", name: "Intelligence proposal and audit",
    overview: "Review who approved a suggested change and what happened next.",
    goal: "Link each executed change to the exact approved proposal.",
    proof: "The recorded proposal and audit use a shared operation identifier.",
    next: "Trace one execution and one rejection through the audit trail.",
    criteria: [
      "The executed change links to the reviewed proposal.",
      "Rejected proposals have no recorded execution.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L264")],
  },
  "entity:accounting-sync-event": {
    parent: "module:accounting", name: "Accounting sync event",
    overview: "Inspect the delivery attempts for one accounting document.",
    goal: "Explain whether the document reached its intended company.",
    proof: "Delivery attempts are stored separately from source transactions.",
    next: "Compare an attempted delivery with its external acknowledgement.",
    criteria: [
      "The history shows each attempt and its result.",
      "Confirmed delivery has an acknowledgement for the correct document.",
    ],
    sources: [source("Component definition", reviewed + "lib/living-map/graph.ts#L266")],
  },
};

// Curated link labels only. Keep the complete design inventory out of client bundles.
export const frameTitles: Record<string, string> = {
  "2873:92630": "Review purchase · split the invoice quantity by size",
  "2873:92178": "Review purchase · 28 received, 2 pending",
  "2873:92712": "Final purchase invoice · Share invoice and Done",
  "2940:22624": "02 · Production Orders home",
  "2941:25054": "42 · Single Sales Order production",
  "2941:24989": "41 · Stock Production Order",
  "2940:22698": "03 · Transfers home",
  "2941:24112": "28 · New transfer · dispatch",
  "2941:24493": "34 · Receive Transfer · partial",
  "2940:23180": "10 · Select two Job Issues",
  "2940:23405": "12 · Job Receive · partial",
  "2956:28861": "02.16 · Issued retail invoice",
  "2956:27156": "01.09 · Sales Orders · active",
  "2960:32775": "03.41 · All five invoiced · handover pending",
  "2959:29703": "04.04 · Return · not saleable · QC hold",
  "2959:30670": "04.21 · Exchange · replacement invoice",
  "2965:34681": "03 · S14 · Employees · searchable directory",
  "2965:34797": "03 · S17 · Job workers · searchable directory",
  "2965:34986": "03 · S20 · Suppliers · searchable directory",
  "2965:38419": "05 · S23 · Godowns · items by selected location",
  "2965:38355": "05 · S09B · Stock journey timeline · Navy / M",
  "2965:33941": "06 · TallyPrime · connected",
  "2973:98519": "B02 · ERP Connections",
  "2965:38559": "07 · S26 · Settings · overview",
  "2965:33119": "01 · More home · Connections collapsed",
  "2965:33292": "01 · More home · Connections expanded",
  "2965:39126": "04 · S13 · PUR-1042 and EX-1042 · purchase details",
  "2965:39205": "04 · More · PUR-1042 / EX-1042 · Historical purchase invoice",
  "2965:33537": "04 · Production records · Orders",
  "2967:39915": "04 · More · PRD-101 · Historical production order",
  "2965:33596": "04 · Production records · Issues & receipts",
  "2965:33664": "04 · Production records · Transfers",
  "2967:39848": "04 · More · JI-501 · Completed historical issue",
  "2965:39342": "04 · More · JI-501 · Original issue slip",
  "2967:39803": "04 · More · JR-601 · Historical receipt · 3 Nov 2026",
  "2965:33714": "04 · Sales invoices · All",
  "2965:33764": "04 · Sales invoices · Outstanding",
  "2965:33805": "04 · Sales invoices · Paid",
  "2965:33846": "04 · Sales invoices · Search result",
  "2965:33887": "04 · Sales invoices · No results",
  "2967:38849": "04 · SI-1042 · original invoice record",
  "2967:38930": "04 · SI-1042 · linked return refund due",
  "2967:39028": "04 · SI-1042 · linked return settled",
  "2967:39126": "04 · SI-1042 · linked adjustment",
  "2967:39216": "04 · SI-1042 · issued invoice",
  "2967:39677": "04 · SI-1042 · correct alteration charge",
  "2967:39720": "04 · SI-1042 · review credit adjustment",
  "2967:39767": "04 · ADJ-104 · adjustment document",
  "2967:41471": "04 · RC-8198 · original split payment receipt",
  "2967:39261": "04 · SI-1042 · select return pieces",
  "2967:39302": "04 · SI-1042 · return goods",
  "2967:39374": "04 · SI-1042 · review return",
  "2967:39421": "04 · SR-104 · return document",
  "2967:39460": "04 · SR-104 · refund payable",
  "2967:39517": "04 · RF01 · Record SR-104 refund",
  "2967:39557": "04 · Review SR-104 refund",
  "2967:39590": "04 · RF02 · SR-104 refund receipt",
  "2965:38567": "07 · S27 · Business details · Example Studio",
  "2965:38577": "07 · S27C · Business details · Edit in place",
  "2965:38590": "07 · S27D · Business details · Edit + choose godown",
  "2965:38606": "07 · S27E · Business details · Edited godown (draft)",
  "2965:38619": "07 · S27M · Business details · saved North Store collapsed",
  "2965:38629": "07 · S27F · Business details · North Store options",
  "2965:38645": "07 · S27B · Business details · Legal & tax expanded",
  "2965:38660": "07 · S27G · Business details · inline Edit + legal expanded",
  "2965:38677": "07 · S27H · Business details · inline Edit + GST choice",
  "2965:38698": "07 · S27I · Business details · inline Edit + registered GST",
  "2965:38716": "07 · S27J · Business details · inline Edit + unregistered GST",
  "2965:38733": "07 · S27K · Business details · saved registered GST",
  "2965:38750": "07 · S27L · Business details · North Store + legal expanded",
  "2965:38765": "07 · S27N · Business details · saved Unregistered",
  "2965:38780": "07 · S27O · Business details · North Store + legal inline Edit",
  "2965:38797": "07 · S27P · Business details · Registered collapsed",
  "2965:38807": "07 · S27Q · Business details · Unregistered collapsed",
  "2965:38817": "07 · S27R · Business details · Registered GST choices",
  "2965:38839": "07 · S27S · Business details · Unregistered GST choices",
  "2965:38860": "07 · S27T · Business details · edit Registered collapsed",
  "2965:38873": "07 · S27U · Business details · edit Unregistered collapsed",
  "2965:38886": "07 · S28 · Codes & names · overview",
  "2965:38896": "07 · S28B · Codes & names · Finished goods expanded",
  "2965:38912": "07 · S28C · Codes & names · Purchased materials expanded",
  "2965:38928": "07 · S28D · Codes & names · Finished goods editing inline",
  "2965:38948": "07 · S28E · Codes & names · Choose separator inline",
  "2965:38971": "07 · S28F · Codes & names · Review version 2 inline",
  "2965:38990": "07 · S28G · Codes & names · Version 2 saved",
  "2965:39007": "07 · S28H · Codes & names · Find by code expanded",
  "2965:39020": "07 · S28I · Codes & names · Alias matches CK18",
  "2965:39035": "07 · S28J · Codes & names · Purchased materials editing inline",
  "2965:39053": "07 · S28K · Codes & names · Finished goods slash draft",
  "2965:39073": "07 · S28L · Codes & names · Version 2 collapsed",
  "2965:39083": "07 · S28M · Codes & names · Editing active version 2",
  "2965:39103": "07 · S28N · Codes & names · Slash selected separator options",
  "2931:22227": "Purchase home · default",
  "2947:26521": "Purchase return · none selected",
  "2947:26536": "Purchase return · first selected",
  "2873:90094": "P02 · Scan invoice",
  "2873:90298": "P57 · Capture · three-page example",
  "2873:90579": "P05 · Upload invoice",
  "2873:90604": "P58 · Invoice reading interrupted",
  "2873:90611": "P03S · Invoice photo not saved · inline recovery",
  "2931:22529": "Manual purchase · default",
  "2873:92600": "Review purchase · sizes saved inline",
  "2877:59078": "Edit captured invoice line",
  "2873:91258": "P16MD · Possible duplicate recorded Purchase · conditional",
  "2873:92645": "Received items · default location",
  "2873:92655": "Received items · two locations",
  "2873:92665": "Received items · partial receipt by size",
  "2882:62664": "Purchase entry · 28 of 30 received",
  "2947:26823": "Print labels · partial receipt · 28 pieces",
  "2947:26863": "Purchase record · return and correction linked",
  "2873:92016": "P25CN · Return recorded · link supplier credit note · contextual sheet",
  "2873:92065": "P25CNA · Supplier credit note · document attached · illustrative",
  "2873:92114": "P25CNV · View linked supplier credit note · contextual details",
  "2873:92218": "Return goods · empty",
  "2878:29163": "Select return pieces · 1 selected",
  "2873:92803": "Select return pieces · two locations",
  "2873:92232": "Return goods · unavailable selected piece",
  "2878:29218": "Review return · 1 piece",
  "2873:92844": "Review return · two locations",
  "2878:29237": "Return document · 1 piece",
  "2873:92370": "Generated return document · 2 pieces",
  "2873:91896": "R08Q · Scan Kalpnaa purchase item · empty example",
  "2940:22547": "01 · Jobs home",
  "2940:22772": "04 · New Job Issue",
  "2940:23104": "09 · Select Job Issues",
  "2940:24003": "19 · Choose production source",
  "2941:24015": "27 · New transfer · receive now",
  "2941:25185": "44 · Edit Production Order",
  "2956:26634": "01.01 · Sell · empty cart",
  "2956:27661": "02.01 · Cart · two pieces · retained sheet",
  "2957:28163": "03.01 · New Sales Order · ready and custom",
  "2959:29539": "04.01 · Return · choose original pieces",
  "2959:31143": "05.01 · Invoices · More records",
  "2965:34130": "02 · S04 · Items · photo-and-code directory",
  "2965:34548": "03 · S11 · Customers · searchable directory",
  "2965:33476": "04 · Purchase records · register",
  "2965:38324": "05 · S09 · Stock & movements · Navy / M",
  "2965:33920": "06 · Connections · directory",
  "2973:98493": "B01 · Printers & Queue",
  "2973:98739": "P01 · Add printer · available devices",
  "2973:98965": "T01 · TallyPrime · setup",
  "2973:99298": "Z04 · Review exceptions",
};

const byId = new Map(GRAPH_NODES.map(node => [node.id, node]));
const HQ_ONLY = /^(lib\/living-map\/agents|scripts\/hq-agents)\//;

// The engineering catalogue retains its original paths, including proposals and
// historical entries that are not part of the merchant's primary navigation.
// A registered goal comes from the graph and remains stable if map copy changes.
function register(id: string, parent: string, overview: string, proof: string) {
  const journey = JOURNEYS[id];
  const node = byId.get(journey.componentId);
  if (!node || reviews[node.id]) throw new Error("Invalid new component " + id);
  reviews[node.id] = {
    parent, name: node.name, overview, goal: node.summary, proof,
    next: journey.check, criteria: [journey.check], sources: [],
  };
}

register("newpurchase", "module:purchase",
  "Start with a supplier invoice or enter the goods by hand, then review and record the receipt.",
  "The purchase entry screen has capture and review paths. A complete receipt still needs a stock and supplier balance check.");
register("confirm", "workflow:purchase.new",
  "Save the reviewed purchase and reopen its record.",
  "The posting operation commits stock and the purchase record together. A visible success message alone cannot prove the balances agree.");
reviews["step:purchase.confirm"].frames = ["2873:92712"];
register("pieces", "workflow:purchase.return",
  "Find and select the goods going back to a supplier.",
  "The piece picker and the selected-piece test cover the selection step. Check that the actual locations match the displayed ones.");
register("returnreview", "workflow:purchase.return",
  "Check the amount and quantities before committing a supplier return.",
  "The return form submits against an original purchase. Verify the dated document and final balances on the target release.");
register("customerwork", "workflow:production.orders",
  "Create a work plan for an existing customer order.",
  "The planner can use an order as its source. Check the link again after the order changes.");
register("stockwork", "workflow:production.orders",
  "Plan a batch of goods to replenish shop stock.",
  "The direct planner records demand separately from receiving finished goods.");
register("dispatch", "workflow:inventory.godown-transfer",
  "Move selected pieces into transit between two locations.",
  "The transfer workspace has separate dispatch and immediate receipt paths.");
register("arrived", "workflow:inventory.godown-transfer",
  "Accept goods at the destination or record a shortage.",
  "The arrival screen records selected pieces. A complete transfer must account for any earlier partial receipts.");
register("selectissue", "workflow:production.job-receive",
  "Find the original work slips for one delivery from a worker.",
  "A delivery can draw on multiple issues. Each issue needs its own traceable balance.");
register("reconcile", "workflow:production.job-receive",
  "Separate returned materials from finished output and work still due.",
  "The receipt flow supports incremental output. Verify the outstanding quantity against the original issue.");
register("cart", "workflow:sales.sale",
  "Find a piece and confirm its variant before adding it to the sale.",
  "The item picker and scanner include exact-piece selection. Verify availability again at checkout.");
register("checkout", "workflow:sales.sale",
  "Record payment or credit and give the customer an invoice.",
  "Checkout includes an invoice review and recovery flow. Reopen the saved record to confirm the result.");
register("promise", "workflow:sales.orders",
  "Capture requirements, quantities and dates for the customer.",
  "The order form supports custom lines alongside items from stock.");
register("fulfil", "workflow:sales.orders",
  "Take an order through preparation, billing and handover.",
  "Order fulfilment includes a separate handover action. Check partial billing and handover independently.");
register("condition", "workflow:sales.return",
  "Check each returned piece before putting it back on sale.",
  "Sales Returns has a source selection flow. Test both saleable and held items against available stock.");
register("resolve", "workflow:sales.return",
  "Settle a return with a replacement, credit or payment.",
  "The settlement screen records the chosen outcome. Check the refund and any replacement against the source invoice.");
register("more", ROOT_ID,
  "Find issued documents, shared records, inventory and service connections.",
  "The More screen groups records, masters and stock locations alongside connection controls. Access depends on the employee’s permissions.");
register("records", "module:more",
  "Look up completed purchases, sales and production work.",
  "The Records menu opens three registers. Check the original documents and linked corrections in each.");
register("productionrecords", "workflow:more.records",
  "Look up production orders, work slips and transfers.",
  "The register separates orders, issues and receipts, and transfers. Check that older records keep their original references.");
register("customers", "module:masters",
  "Find the right customer and review their account.",
  "The customer directory opens linked account details. Confirm that similar names never combine balances.");
register("employees", "module:masters",
  "Maintain staff records separately from sign-in permissions.",
  "The staff directory and access administration use different routes. Role labels describe employees without granting account access.");
register("workers", "module:masters",
  "Find a job worker and review their work history.",
  "The job worker view uses the shared master directory. Check the worker’s identity against an actual job.");
register("suppliers", "module:masters",
  "Find supplier details and follow balances back to purchases.",
  "The supplier directory uses shared master records. Verify a balance with both an invoice and a return.");
register("locations", "module:inventory",
  "Review the stock held in a specific location.",
  "The godown directory exists. Staff still need to check the available quantity after a transfer.");
register("connections", "module:more",
  "Inspect connection settings and follow up on disconnected services.",
  "More shows a service’s connection state. A connected service can still have documents awaiting delivery.");
register("device", "workflow:more.connections",
  "Check the desktop paired with the shop.",
  "The settings page lists paired devices and applies Bridge access checks. Confirm a real print on a designated test device.");
register("whatsapp", "module:production",
  "Keep WhatsApp updates alongside the relevant job, with staff responsible for receiving stock.",
  "The documented local test used a fake provider. A live WhatsApp channel has not been verified.");
register("scanner", "module:vision",
  "Use a label to find a job or select a piece in context.",
  "The release notes map scanner states to code and test cases. Camera performance on physical phones still needs review.");

// Added on 21 December 2026 from code on main, the HQ branch and open pull requests.
// A proposed item's proof names only the pull request that holds its code.
const onPull = (numbers: number[], what: string) => pullProof(numbers) + " " + what;
register("passport", "module:masters",
  "One record per product that holds its photos, reviewed facts and analysis.",
  "The passport library, review and photo services and the product API are on main with tests. The old /products pages redirect to More › Products.");
register("tax", "module:masters",
  "Review each item's tax profile and apply GST only from reviewed rates.",
  "Reviewed tax profiles and the sale and purchase GST calculations are on main with tests. No return has been prepared from them.");
register("smartcapture", "module:vision",
  "Check a photo or document before it is analysed.",
  "Quality checks, upload recovery and the capture API are on main with tests. Behaviour on shop phones is not recorded.");
register("channelsync", "technology:sync",
  "Confirm how each Shopify variant maps to a Threadflo item before a sync relies on it.",
  pullProof([112, 123]) + " Variant review, its API and screen are on main with fixture and local database tests. No connected store has confirmed a mapping.");
register("offline", "technology:sync",
  "Write down sales and receipts while offline without changing stock or money.",
  pullProof([64, 162]) + " Offline notes stay in one browser and are never posted. The device test is recorded separately.");
register("founderhq", "module:observability",
  "Today, the five-part Map and the Work queue for both founders.",
  pullProof([139, 140, 161]) + " Today, the Map and the worker queue are on main. Read-only checks and notifications are on the HQ branch.");
for (const [key, what] of [
  ["stacklibrarian", "Propose-only. Its code and tests are on the HQ branch, not on main."],
  ["releasesteward", "Propose-only. Its code and tests are on the HQ branch, not on main."],
  ["evalsteward", "Propose-only. Its code and tests are on the HQ branch, not on main."],
  ["triage", "Propose-only. Its code and tests are on the HQ branch, not on main."],
] as const) {
  const node = byId.get(JOURNEYS[key].componentId)!;
  register(key, "technology:founder-hq", node.summary, onPull(node.reviews ?? [], what));
}
for (const [key, parent] of [
  ["handoff", "technology:founder-hq"], ["brainkeeper", "technology:founder-hq"], ["agentnetwork", "technology:agents"],
  ["listing", "module:masters"], ["onboarding", "module:masters"], ["gst", "module:accounting"],
  ["connectionhealth", "module:accounting"], ["booksposting", "module:accounting"], ["exportformat", "module:accounting"],
  ["mappinglinking", "module:accounting"], ["festive", "module:intelligence"], ["costing", "module:intelligence"],
  ["karigar", "module:production"], ["wholesale", "module:sales"], ["buyers", "module:sales"], ["returnsinsight", "module:sales"],
] as const) {
  const node = byId.get(JOURNEYS[key].componentId)!;
  register(key, parent, node.summary, onPull(node.reviews ?? [], "Its code is on that branch only. Nothing is on main."));
}

// Twelve items from the second HQ, under its parents. The goal, next check and
// criteria are its wording. The proof is each pull request's state, read again
// on 21 December 2026, and what the code on main now holds where that changed.
export function pullProof(numbers: number[]) {
  return "Pull requests checked on " + PULLS_CHECKED_ON + ": " + numbers.map(describePull).join("; ") + ".";
}
function adopt(id: string, parent: string, numbers: number[], next: string, criteria: string[], fact?: string) {
  const node = byId.get(id);
  if (!node || reviews[id]) throw new Error("Invalid adopted component " + id);
  reviews[id] = { parent, name: node.name, overview: node.summary, goal: node.summary,
    proof: pullProof(numbers) + (fact ? " " + fact : ""), next, criteria, sources: [] };
}
const external = "intelligence:external", decisions = "intelligence:decisions";
adopt(external, "module:intelligence", [96, 109, 97, 99],
  "Compare a buyer question with the product page and show what the evidence cannot tell us.",
  ["Every claim links to its source and date.", "An isolated comment cannot establish a trend.", "Examples and real observations stay separate."]);
adopt("intelligence:competitors", external, [109, 136, 151],
  "Compare two captures of the same cap and separate a sale price from a permanent change.",
  ["Each change has a before and after record.", "A missing page is not a stockout."],
  "Capture, diffs and the competitor store are on main with tests and a migration. No app screen reads the store yet.");
adopt("intelligence:geography", external, [97],
  "Compare two PIN codes with different delivery histories and explain when district data is too coarse.",
  ["District estimates are labelled.", "A low order count is flagged before drawing conclusions."]);
adopt("intelligence:signals", external, [93, 99, 96],
  "Check whether several independent buyers ask about cap fit after duplicate posts are removed.",
  ["One source cannot count as several buyers.", "Questions are matched to the correct product."]);
adopt("intelligence:communications", "module:intelligence", [88],
  "Show a size request followed later by a stockout reply. Compare it with an in-stock reply.",
  ["Quoted messages do not create false demand.", "A delayed answer resolves the right question.", "The shop still works without connected messaging."]);
adopt(decisions, "module:intelligence", [125, 136],
  "Decide whether to reorder one cap. Remove the sales history and check that the answer changes.",
  ["Each recommendation cites the records behind it.", "Missing evidence and conflicting signals are visible.", "No order is placed automatically."],
  "The decision questions and read-only founder pages are on main. They read a committed pack built from synthetic merchants.");
adopt("intelligence:reorder", decisions, [125, 136],
  "Compare sales, remaining stock, pending deliveries and demand for one colourway.",
  ["Already ordered units count once.", "A stockout is distinguished from slow demand."],
  "The reorder question is on main and runs on synthetic merchants only.");
adopt("intelligence:assortment", decisions, [125, 109, 136],
  "Compare two similar caps and show how the answer changes without a comparable competitor price.",
  ["Prices are compared on equivalent terms.", "Unknown margins are disclosed."],
  "The assortment and pricing questions are on main and run on synthetic merchants and recorded captures only.");
adopt("intelligence:categories", "module:vision", [115, 104],
  "Test a baseball cap and a flat cap with unfamiliar photos and inspect the mistakes.",
  ["Staff can correct the proposed category.", "Uncertain types remain unclassified.", "Artwork tags stay subject to review."]);
adopt("technology:sync", ROOT_ID, [123, 65, 100],
  "Replay a Shopify update twice, then disconnect it and check local sales.",
  ["An imported record does not change native stock twice.", "A missing integration does not block local work."]);
adopt("technology:agents", ROOT_ID, [101, 116],
  "Trace a single task from the founder request through review and a retry.",
  ["A duplicate request cannot create a second action.", "A draft does not approve itself."]);
adopt("technology:models", ROOT_ID, [115, 119, 126, 150],
  "Compare two models on the same unseen questions. Check incorrect answers and refusals.",
  ["Compare on the same examples.", "Record cost and speed alongside accuracy."]);

// Outside systems with no founder-written goal. The proof repeats what the
// repository's own notes record. None of them records a live connection.
function outside(id: string, parent: string, overview: string, proof: string, notes: string) {
  const node = byId.get(id);
  if (!node || reviews[id]) throw new Error("Invalid integration " + id);
  reviews[id] = { parent, name: node.name, overview, goal: null, proof, criteria: [],
    next: "Write the goal, then check a live connection.", sources: [source("Recorded notes", reviewed + notes)] };
}
outside("integration:tally", "module:accounting", "Send accounting vouchers to TallyPrime through the shop computer.",
  "The research adapters ran against fixtures only. Their notes record no connected Tally company on that path. The pairing screen from #160 is built; no live connection verified.",
  "docs/integrations/research/tally-zoho/README.md");
outside("integration:shopify", "workflow:more.connections", "Read orders, products and stock from a Shopify store.",
  "OAuth connect built (#160); inactive until PROVIDER_TOKEN_ENCRYPTION_KEY and provider settings are set; no live connection verified. The research adapter ran against fixture transports only.",
  "docs/integrations/research/shopify-razorpay/README.md");
outside("integration:razorpay", "workflow:more.connections", "Read payments and settlements from Razorpay.",
  "OAuth connect built (#160); inactive until PROVIDER_TOKEN_ENCRYPTION_KEY and provider settings are set; no live connection verified. The research adapter ran against fixture transports only.",
  "docs/integrations/research/shopify-razorpay/README.md");
outside("integration:whatsapp", "workflow:more.connections", "Send and receive WhatsApp messages through the Cloud API.",
  "Tested locally against a fake Graph API. The runbook records that no real WhatsApp message has been sent.",
  "docs/communications/README.md");
// Checked against main 13683148 on 21 December 2026.
const current = repository + "blob/" + SOURCE_REVISION + "/";
function later(id: string, parent: string, overview: string, proof: string, notes: string) {
  outside(id, parent, overview, proof, notes);
  reviews[id].sources = [source("Recorded notes", current + notes)];
}
later("integration:meta-ads", "workflow:more.connections", "Read an owner's ad account and campaign performance from Meta Ads.",
  "OAuth connect is built (#160); inactive until META_TOKEN_ENCRYPTION_KEY and the Meta app settings are set; no live connection verified.",
  "docs/integrations/research/meta-ads/README.md");
later("integration:shiprocket", "workflow:more.connections", "Read shipment and COD remittance reports from Shiprocket.",
  "Research status. The adapter runs against fixtures; no shop's Shiprocket account is connected.",
  "docs/integrations/research/shiprocket-delhivery/README.md");
later("integration:delhivery", "workflow:more.connections", "Read shipment and COD remittance reports from Delhivery.",
  "Research status. The adapter runs against fixtures; no shop's Delhivery account is connected.",
  "docs/integrations/research/shiprocket-delhivery/README.md");

export const atlas: Record<string, AtlasEntry> = Object.create(null);
const children = new Map<string, string[]>();
for (const [id, review] of Object.entries(reviews)) {
  const node = byId.get(id);
  if (!node) throw new Error("Missing graph node for " + id);
  const sources = [...review.sources];
  const frames = [...(review.frames ?? [])];
  for (const n of node.reviews ?? []) sources.push(source("Review #" + n, repository + "pull/" + n));
  // Code on an open pull request is linked to that pull request, never to this branch.
  for (const plan of node.planned ?? []) sources.push(source("Planned code · #" + plan.pr, repository + "pull/" + plan.pr + "/files"));
  const journey = journeyByComponent[id];
  if (journey) {
    const frame = journey.frame.replace("-", ":");
    // December's scanner design is linked separately. It was never in the
    // November capture inventory and must not change its review counts.
    if (frame && frameTitles[frame] && !frames.includes(frame)) frames.push(frame);
    for (const link of journeyReferences(journey)) {
      if (link.label === "GitHub" || (link.label.startsWith("Figma") && frames.includes(frame))) continue;
      if (!sources.some(item => item.href === link.href)) sources.push(link);
    }
  }
  for (const [label, path] of [
    ["Implementation", node.evidence.code[0]],
    ["Test source", node.evidence.tests?.[0]],
  ] as const) {
    if (!path) continue;
    // Checked on 21 December 2026: main 13683148, or the HQ branch for its own agents.
    const at = HQ_ONLY.test(path) ? HQ_BRANCH_REVISION : SOURCE_REVISION;
    const base = repository + (/\.[^/]+$/.test(path) ? "blob/" : "tree/") + at + "/";
    const href = base + path;
    if (!sources.some(link => link.href.split("#")[0] === href)) sources.push(source(label, href));
  }
  atlas[id] = {
    families: [], ...review, frames, sources,
    proposed: node.status === "proposed",
  };
  if (review.parent !== null) {
    const siblings = children.get(review.parent) ?? [];
    siblings.push(id);
    children.set(review.parent, siblings);
  }
}

export function childrenOf(id: string): string[] {
  return [...(children.get(id) ?? [])];
}

/** Follow only the editorial parents. Unknown IDs never fall back to the root. */
export function trail(id: string): string[] {
  if (!atlas[id]) return [];
  const seen = new Set<string>();
  let current: string | null = id;
  while (current !== null) {
    if (!atlas[current] || seen.has(current)) throw new Error("Invalid Living Map hierarchy at " + current);
    seen.add(current);
    current = atlas[current].parent;
  }
  return Array.from(seen).reverse();
}
