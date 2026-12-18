// Short names describe navigation only. Persist notes, ratings and session scopes
// by componentId. The goal below is editorial guidance, never an approved revision.
export type Journey = {
  id: string;
  componentId: string;
  name: string;
  icon: string;
  /** Null until a founder writes one. The map then shows "Goal needed". */
  goal: string | null;
  kids: string[];
  frame: string;
  book: number;
  check: string;
  related: string[];
  source: string;
  badge: string;
};

export const JOURNEYS: Record<string, Journey> = Object.create(null);
export const journeyParents: Record<string, string> = Object.create(null);
export const journeyByComponent: Record<string, Journey> = Object.create(null);

type Optional = "kids" | "frame" | "related" | "badge";
type Definition = Omit<Journey, "id" | "componentId" | Optional> & Partial<Pick<Journey, Optional>>;

// Edges in kids or related may point across sections. Only the declared parent
// determines the breadcrumb. Neither kind of link grants access to its endpoint.
function add(id: string, componentId: string, parent: string | null, data: Definition) {
  if (JOURNEYS[id] || (componentId && journeyByComponent[componentId])) {
    throw new Error("Duplicate journey or component " + id);
  }
  const journey = { id, componentId, kids: [], frame: "", related: [], badge: "", ...data };
  JOURNEYS[id] = journey;
  if (componentId) journeyByComponent[componentId] = journey;
  if (parent) journeyParents[id] = parent;
}

// App. The directory key stays "modules" so saved links keep working.
add("modules", "infra:threadflo", null, {
  name: "Threadflo", icon: "network", book: 1,
  kids: ["purchase", "production", "sales", "more"],
  goal: "Let staff record work as it happens so the owner can trace every piece, every handoff and every balance.",
  check: "Follow one piece from the supplier to a customer and back. Can the owner explain both the stock count and the money owed?",
  source: "PRODUCT.md",
});

// Purchase
add("purchase", "module:purchase", "modules", {
  name: "Purchase", icon: "package-open", book: 3, frame: "2931-22227",
  kids: ["newpurchase", "supplierreturn"], related: ["purchaserecords"],
  goal: "Record what arrived, where the goods went and what the shop owes the supplier after any returns.",
  check: "An invoice lists 30 pieces. Only 28 arrive. The shop can sell 28, and the missing two stay visible.",
  source: "components/threadflo/purchase-entry/PurchaseHome.tsx",
});
add("newpurchase", "workflow:purchase.new", "purchase", {
  name: "New purchase", icon: "file-plus-2", book: 3, frame: "2873-90094",
  kids: ["capture", "review", "receive", "confirm"], related: ["invoice", "purchaserecords"],
  goal: "Turn a supplier invoice into an accurate record of the goods received, even when the delivery is incomplete.",
  check: "Compare the original invoice, the actual quantities received and the stock visible in Sales.",
  source: "components/threadflo/purchase-entry/PurchaseEntry.tsx",
});
add("capture", "step:invoice.upload", "newpurchase", {
  name: "Add an invoice", icon: "scan-line", book: 3, frame: "2873-90094",
  related: ["invoice"],
  goal: "Let staff scan, upload or enter a supplier invoice, then check what Threadflo read.",
  check: "If a scan is interrupted, staff can still enter the invoice without losing the photo.",
  source: "components/threadflo/purchase-entry/ScanPages.tsx",
});
add("review", "workflow:purchase.review", "newpurchase", {
  name: "Review items", icon: "list-checks", book: 3, frame: "2873-92630",
  related: ["items", "invoice"],
  goal: "Match the supplier, items, sizes, quantities and prices before anything changes in stock.",
  check: "Split a line into sizes and check that the total still agrees with the invoice.",
  source: "components/threadflo/purchase-entry/PurchaseReview.tsx",
});
add("receive", "workflow:purchase.inward", "newpurchase", {
  name: "Receive stock", icon: "package-check", book: 3, frame: "2873-92665",
  related: ["locations", "sell"],
  goal: "Count only the pieces that actually arrived, in the location where staff put them.",
  check: "For 30 invoiced and 28 received, the other two stay pending. Confirming twice must leave 28 available.",
  source: "lib/threadflo/purchase-receiving.ts",
});
add("confirm", "step:purchase.confirm", "newpurchase", {
  name: "Confirm purchase", icon: "file-check-2", book: 3, frame: "2882-62664",
  related: ["purchaserecords"],
  goal: "Save the purchase once and keep the original invoice available for corrections and returns.",
  check: "Reopen the saved purchase and match the supplier balance and the change in available stock.",
  source: "components/threadflo/retail/RecordedPurchase.tsx",
});
add("supplierreturn", "workflow:purchase.return", "purchase", {
  name: "Purchase return", icon: "undo-2", book: 3, frame: "2947-26521",
  kids: ["original", "pieces", "returnreview"], related: ["purchaserecords"],
  goal: "Send eligible goods back against their original invoice and update the stock and supplier balance once.",
  check: "Return one piece from each of two locations. The original invoice shows both pieces and each location loses one.",
  source: "components/threadflo/retail/PurchaseReturn.tsx",
});
add("original", "step:purchase.return-source", "supplierreturn", {
  name: "Find the invoice", icon: "file-search", book: 3, frame: "2947-26536",
  related: ["purchaserecords"],
  goal: "Identify the original purchase and show only goods that can still be returned.",
  check: "Scan an item code shared by two invoices. Staff must choose the original invoice before continuing.",
  source: "app/api/purchase-invoices/return-origins/route.ts",
});
add("pieces", "step:purchase.return-pieces", "supplierreturn", {
  name: "Choose pieces", icon: "scan-barcode", book: 3, frame: "2873-92803",
  related: ["scanner", "locations"],
  goal: "Let staff find eligible pieces by scan or search and see where each one is held.",
  check: "Select pieces in two locations and check that the correct location appears on each line.",
  source: "components/threadflo/retail/PurchaseReturnPiecePicker.tsx",
});
add("returnreview", "step:purchase.return-confirm", "supplierreturn", {
  name: "Confirm return", icon: "check-check", book: 3, frame: "2873-92844",
  related: ["purchaserecords"],
  goal: "Show the exact stock and balance change before saving the return.",
  check: "Verify that retrying the confirmation cannot deduct the same pieces again.",
  source: "components/threadflo/retail/PurchaseReturn.tsx",
});

// Production
add("production", "module:production", "modules", {
  name: "Production", icon: "factory", book: 3, frame: "2940-22547",
  kids: ["jobs", "productionorders", "transfers", "jobreceive"], related: ["productionrecords"],
  goal: "Know who holds each piece, what work is due and what came back. Account for the full quantity at every handoff.",
  check: "Reconcile a partial receipt against the original job. The balance must still show against the right worker.",
  source: "components/threadflo/production/ProductionWorkspace.tsx",
});
add("jobs", "workflow:production.workspace", "production", {
  name: "Jobs", icon: "clipboard-list", book: 3, frame: "2940-22547",
  kids: ["issue", "follow"], related: ["whatsapp", "scanner"],
  goal: "See open work by worker and issue pieces against a clear job.",
  check: "Staff can identify exactly which pieces are still with a worker.",
  source: "components/threadflo/production/ProductionWorkspace.tsx",
});
add("issue", "workflow:production.job-issue", "jobs", {
  name: "Issue work", icon: "send", book: 3, frame: "2940-22772",
  related: ["workers"],
  goal: "Give the right material to the right worker and keep a slip showing what left the shop.",
  check: "Open the issue slip and verify the worker, quantity and order.",
  source: "components/threadflo/production/JobIssueComposer.tsx",
});
add("follow", "entity:production-job", "jobs", {
  name: "Track open jobs", icon: "clock-3", book: 3, frame: "2940-22547",
  related: ["whatsapp", "jobreceive"],
  goal: "Find work that is due and distinguish a worker update from a confirmed receipt.",
  check: "A message saying ten pieces are ready leaves the quantity received unchanged.",
  source: "components/threadflo/production/JobListCard.tsx",
});
add("productionorders", "workflow:production.orders", "production", {
  name: "Production Orders", icon: "notebook-tabs", book: 3, frame: "2940-22624",
  kids: ["customerwork", "stockwork"], related: ["orders"],
  goal: "Translate customer demand or a stock requirement into work with a traceable outcome.",
  check: "Trace a made-to-order item back to its Sales Order and forward to receipt.",
  source: "components/threadflo/production/ProductionOrders.tsx",
});
add("customerwork", "step:production.customer-order", "productionorders", {
  name: "For a customer", icon: "user-round", book: 3, frame: "2941-25054",
  related: ["orders"],
  goal: "Preserve the customer’s exact requirements through production.",
  check: "The finished item can be traced to the correct order line.",
  source: "components/threadflo/production/FulfilmentDemandPlan.tsx",
});
add("stockwork", "step:production.stock-order", "productionorders", {
  name: "For stock", icon: "boxes", book: 3, frame: "2941-24989",
  related: ["jobreceive"],
  goal: "Plan the quantity to make for the shop without counting planned pieces as available.",
  check: "The available quantity changes only after receipt.",
  source: "components/threadflo/production/DirectDemandPlan.tsx",
});
add("transfers", "workflow:inventory.godown-transfer", "production", {
  name: "Transfers", icon: "arrow-right-left", book: 3, frame: "2940-22698",
  kids: ["dispatch", "arrived"], related: ["locations"],
  goal: "Move goods between locations without double counting pieces or losing track of goods in transit.",
  check: "If a destination receives only part of a shipment, staff can identify the balance still in transit.",
  source: "components/threadflo/production/TransferWorkspace.tsx",
});
add("dispatch", "step:production.dispatch-transfer", "transfers", {
  name: "Dispatch stock", icon: "truck", book: 3, frame: "2941-24112",
  related: ["movements"],
  goal: "Record which pieces left and where they are going.",
  check: "Dispatched goods cannot be sold twice across locations.",
  source: "components/threadflo/production/TransferWorkspace.tsx",
});
add("arrived", "step:production.receive-transfer", "transfers", {
  name: "Receive transfer", icon: "package-check", book: 3, frame: "2941-24493",
  related: ["locations"],
  goal: "Record what arrived and keep shortages visible for follow-up.",
  check: "A partial transfer retains a traceable outstanding quantity.",
  source: "components/threadflo/production/TransferPieceArrival.tsx",
});
add("jobreceive", "workflow:production.job-receive", "production", {
  name: "Job Receive", icon: "package-check", book: 3, frame: "2940-23104",
  kids: ["selectissue", "reconcile"], related: ["whatsapp", "scanner"],
  goal: "Record the finished pieces and unused material that came back from each job.",
  check: "Distinguish a worker saying the job is ready from staff actually receiving it.",
  source: "components/threadflo/production/JobReceive.tsx",
});
add("selectissue", "step:production.select-issue", "jobreceive", {
  name: "Select issues", icon: "list-checks", book: 3, frame: "2940-23180",
  related: ["jobs"],
  goal: "Link returned work to the correct issue slip, even when multiple jobs come back together.",
  check: "Two jobs stay traceable after a single receipt.",
  source: "components/threadflo/production/MultiIssueReceive.tsx",
});
add("reconcile", "step:production.reconcile-receipt", "jobreceive", {
  name: "Check quantities", icon: "scale", book: 3, frame: "2940-23405",
  related: ["productionrecords"],
  goal: "Account for finished output, unused material and remaining work before closing the job.",
  check: "A partial return must leave the unfinished quantity against the worker.",
  source: "components/threadflo/production/IncrementalReceive.tsx",
});

// Sales
add("sales", "module:sales", "modules", {
  name: "Sales", icon: "shopping-bag", book: 4, frame: "2956-26634",
  kids: ["sell", "orders", "exchanges"], related: ["salesrecords"],
  goal: "Sell available pieces, keep promises on orders and make every payment or return traceable to the right invoice.",
  check: "Complete one sale and one exchange. The shop can explain which pieces and how much credit the customer now has.",
  source: "components/threadflo/sales/SalesNavigator.tsx",
});
add("sell", "workflow:sales.sale", "sales", {
  name: "Sell", icon: "shopping-cart", book: 4, frame: "2956-26634",
  kids: ["cart", "checkout"], related: ["scanner", "salesrecords"],
  goal: "Turn the right pieces into a correct invoice with a clear amount paid and balance due.",
  check: "The last available piece can be sold only once.",
  source: "components/threadflo/sales/SalesHome.tsx",
});
add("cart", "step:sales.select-pieces", "sell", {
  name: "Select pieces", icon: "scan-barcode", book: 4, frame: "2956-27661",
  related: ["scanner", "items"],
  goal: "Help staff find an available variant quickly by search or barcode.",
  check: "Check the size, colour and location before adding the item.",
  source: "components/threadflo/sales/ExactPieceSelectionRow.tsx",
});
add("checkout", "step:sales.checkout", "sell", {
  name: "Issue invoice", icon: "receipt", book: 4, frame: "2956-28861",
  related: ["salesrecords", "cash"],
  goal: "Show what was sold, how much was paid and what is still due.",
  check: "Reopen the issued invoice and reconcile it to the customer account.",
  source: "components/threadflo/sales/SalesCheckout.tsx",
});
add("orders", "workflow:sales.orders", "sales", {
  name: "Sales Orders", icon: "notebook-tabs", book: 4, frame: "2956-27156",
  kids: ["promise", "fulfil"], related: ["productionorders", "ops"],
  goal: "Track what the customer was promised from order through production, invoicing and handover.",
  check: "A mixed order keeps its ready pieces and custom work traceable across partial handovers.",
  source: "components/threadflo/sales/SalesOrders.tsx",
});
add("promise", "step:sales.record-order", "orders", {
  name: "Take the order", icon: "clipboard-pen", book: 4, frame: "2957-28163",
  related: ["productionorders"],
  goal: "Capture ready and made-to-order pieces with their requirements and expected dates.",
  check: "Custom requirements remain linked to the correct line.",
  source: "components/threadflo/sales/SalesOrders.tsx",
});
add("fulfil", "step:sales.fulfil-order", "orders", {
  name: "Fulfil the order", icon: "package-check", book: 4, frame: "2960-32775",
  related: ["ops"],
  goal: "Distinguish what is ready, what has been invoiced and what the customer actually received.",
  check: "Invoiced pieces awaiting handover must remain visible.",
  source: "components/threadflo/sales/OrderPhysicalHandover.tsx",
});
add("exchanges", "workflow:sales.return", "sales", {
  name: "Returns & exchanges", icon: "repeat-2", book: 4, frame: "2959-29539",
  kids: ["condition", "resolve"], related: ["salesrecords", "cash"],
  goal: "Resolve a return against the original invoice, including the condition of each piece and any money owed.",
  check: "An item on quality hold stays out of saleable stock. The customer’s refund remains traceable.",
  source: "components/threadflo/sales/SalesExchange.tsx",
});
add("condition", "step:sales.inspect-return", "exchanges", {
  name: "Inspect pieces", icon: "search-check", book: 4, frame: "2959-29703",
  related: ["locations"],
  goal: "Separate items that can return to sale from those that need inspection.",
  check: "A quality hold never increases available stock.",
  source: "components/threadflo/sales/SalesReturns.tsx",
});
add("resolve", "step:sales.settle-return", "exchanges", {
  name: "Refund or replace", icon: "refresh-ccw", book: 4, frame: "2959-30670",
  related: ["cash"],
  goal: "Record the replacement invoice, credit or actual refund against the return.",
  check: "Show whether the refund is still due or has been paid.",
  source: "components/threadflo/sales/ReturnSettlement.tsx",
});

// More
add("more", "module:more", "modules", {
  name: "More", icon: "layout-grid", book: 2, frame: "2965-33119",
  kids: ["records", "masters", "inventory", "connections"],
  goal: "Give staff one place to find past work, maintain shared details, locate stock and check connections.",
  check: "Follow an invoice to its supplier and the affected stock movements without re-entering information.",
  source: "components/threadflo/More.tsx",
});
add("records", "workflow:more.records", "more", {
  name: "Records", icon: "files", book: 2, frame: "2965-33119",
  kids: ["salesrecords", "purchaserecords", "productionrecords"],
  goal: "Reopen the original document and trace later changes without redoing a transaction.",
  check: "A return links back to its source invoice and a receipt to its job.",
  source: "components/threadflo/More.tsx",
});
add("salesrecords", "entity:sale", "records", {
  name: "Sales invoices", icon: "receipt", book: 4, frame: "2965-33714",
  related: ["exchanges"],
  goal: "Find issued invoices, outstanding payments and linked returns.",
  check: "Open a partly paid invoice and identify the amount still due.",
  source: "components/threadflo/sales/SalesInvoiceIndex.tsx",
});
add("purchaserecords", "entity:purchase", "records", {
  name: "Purchase records", icon: "file-text", book: 3, frame: "2965-33476",
  related: ["newpurchase", "supplierreturn"],
  goal: "Find a supplier invoice, its receipts and any related returns.",
  check: "The recorded purchase remains available after a return.",
  source: "app/more/purchases/page.tsx",
});
add("productionrecords", "workflow:more.production-records", "records", {
  name: "Production records", icon: "factory", book: 3, frame: "2965-33537",
  related: ["jobs", "transfers"],
  goal: "Trace orders, issues and receipts back to the work that produced them.",
  check: "Follow a job from its issue slip to its received pieces.",
  source: "components/threadflo/production/ProductionRecords.tsx",
});
add("masters", "module:masters", "more", {
  name: "Masters", icon: "book-open", book: 2, frame: "2965-34130",
  kids: ["items", "customers", "employees", "workers", "suppliers"],
  goal: "Use the same item and party details everywhere without creating duplicate records.",
  check: "A change to a supplier’s contact details keeps historical purchases intact.",
  source: "components/threadflo/Masters.tsx",
});
add("items", "workflow:masters.item-catalogue", "masters", {
  name: "Items", icon: "shirt", book: 2, frame: "2965-34130",
  related: ["vision"],
  goal: "Identify each design, variant and label consistently across Purchase and Sales.",
  check: "Two colourways can be distinguished without duplicating the design.",
  source: "app/more/products/page.tsx",
});
add("customers", "workflow:masters.customers", "masters", {
  name: "Customers", icon: "users", book: 2, frame: "2965-34548",
  related: ["salesrecords"],
  goal: "Keep a shared customer record linked to orders and balances.",
  check: "Staff can follow an outstanding balance to its invoice.",
  source: "components/threadflo/Customers.tsx",
});
add("employees", "workflow:masters.employees", "masters", {
  name: "Employees", icon: "contact", book: 2, frame: "2965-34681",
  goal: "Keep each employee’s role and location up to date, with sign-in access managed separately.",
  check: "Changing an employee’s role label alone must never grant access to an account.",
  source: "app/more/staff/page.tsx",
});
add("workers", "workflow:masters.job-workers", "masters", {
  name: "Job workers", icon: "scissors", book: 2, frame: "2965-34797",
  related: ["jobs"],
  goal: "Keep each worker’s contact details, work history and outstanding jobs together.",
  check: "A worker’s record opens the correct jobs.",
  source: "app/more/karigars/page.tsx",
});
add("suppliers", "workflow:masters.suppliers", "masters", {
  name: "Suppliers", icon: "store", book: 2, frame: "2965-34986",
  related: ["purchaserecords"],
  goal: "Identify the supplier behind each purchase and return.",
  check: "A supplier balance can be traced to the underlying purchases.",
  source: "app/more/suppliers/page.tsx",
});
add("inventory", "module:inventory", "more", {
  name: "Inventory & locations", icon: "warehouse", book: 3, frame: "2965-38324",
  kids: ["locations", "movements"], related: ["transfers", "stock"],
  goal: "Explain where every piece is, what is available and why stock changed.",
  check: "A transfer moves a piece without increasing the total held by the business.",
  source: "components/threadflo/Godowns.tsx",
});
add("locations", "workflow:inventory.godowns", "inventory", {
  name: "Godowns", icon: "map-pin", book: 3, frame: "2965-38419",
  related: ["transfers"],
  goal: "Find the available quantity in a specific location.",
  check: "Changing godowns changes the visible items and quantities.",
  source: "components/threadflo/Godowns.tsx",
});
add("movements", "entity:inventory-movement", "inventory", {
  name: "Stock movements", icon: "history", book: 3, frame: "2965-38355",
  related: ["records"],
  goal: "Trace a change in stock to the exact purchase, job, transfer or sale that caused it.",
  check: "Each movement points to an identifiable source record.",
  source: "components/threadflo/StockMovementHistory.tsx",
});
add("connections", "workflow:more.connections", "more", {
  name: "Connections", icon: "plug", book: 2, frame: "2965-33920",
  kids: ["accounting", "sync", "device"], related: ["bridge"],
  goal: "Show which services are connected, what is waiting and where a failure needs attention.",
  check: "An owner can distinguish an active connection from successful delivery of a specific record.",
  source: "components/threadflo/MoreConnections.tsx",
});
add("accounting", "module:accounting", "connections", {
  name: "Accounting", icon: "landmark", book: 6, frame: "2965-33941",
  related: ["sync"],
  goal: "See which accounts receive records and whether delivery succeeded.",
  check: "A connected company can still show a failed delivery.",
  source: "components/threadflo/Connections.tsx",
});
add("sync", "workflow:bridge.erp-sync", "connections", {
  name: "Accounting sync", icon: "refresh-cw", book: 6, frame: "2973-98519",
  related: ["accounting", "zoho", "bridge"],
  goal: "Deliver a record to the correct accounting company and reconcile exceptions.",
  check: "A retry cannot create a duplicate accounting entry.",
  source: "docs/bridge/IMPLEMENTATION_STATUS.md",
});
add("device", "step:more.bridge-status", "connections", {
  name: "Bridge status", icon: "monitor", book: 2, frame: "2965-33292",
  related: ["bridge"],
  goal: "See which desktop is paired and whether it is available.",
  check: "The shop can identify the device responsible for printing.",
  source: "app/more/settings/bridge/page.tsx",
});

// Agents
add("agents", "", null, {
  name: "Agents", icon: "bot", book: 8,
  kids: ["whatsapp", "help", "stock", "ops", "cash", "ads", "storefront"],
  goal: "Help staff finish real work and make decisions with evidence they can check.",
  check: "For each agent, check what triggered it, what it used, what it proposed and which actions needed approval.",
  source: "lib/intelligence/agent-roles.ts",
});
add("whatsapp", "workflow:communications.whatsapp", "agents", {
  name: "WhatsApp", icon: "message-circle", badge: "Workflow", book: 3,
  kids: ["follow", "jobreceive"], related: ["jobs"],
  goal: "Attach a worker’s update to the right production job while leaving the physical receipt to staff.",
  check: "A message saying “Ten pieces ready” should update the job conversation. Available stock stays unchanged until someone receives the pieces.",
  source: "docs/communications/README.md",
});
add("help", "agent:customer-assistance", "agents", {
  name: "Customer Assistance", icon: "messages-square", book: 4,
  kids: ["items", "orders"],
  goal: "Help a staff member answer a customer from verified product or order information.",
  check: "The suggested reply distinguishes a confirmed handover date from an estimate. Staff choose what to send.",
  source: "docs/intelligence/agent-phase-1.md",
});
add("stock", "agent:product-stock", "agents", {
  name: "Product & Stock", icon: "boxes", book: 1,
  kids: ["inventory", "purchase"],
  goal: "Help the owner decide what to replenish and which slow-moving items need attention.",
  check: "Show stock, demand and uncertainty behind each recommendation, then check the outcome.",
  source: "89",
});
add("ops", "agent:order-operations", "agents", {
  name: "Order Operations", icon: "truck", book: 1,
  kids: ["orders", "fulfil"],
  goal: "Follow an accepted order through dispatch, delivery and any exception that still needs attention.",
  check: "A printed courier label never counts as proof that a parcel was handed over.",
  source: "90",
});
add("cash", "agent:cash-reconciliation", "agents", {
  name: "Cash & Reconciliation", icon: "wallet", book: 1,
  kids: ["salesrecords", "resolve"],
  goal: "Match what the business should receive or refund against what actually happened.",
  check: "A refund without evidence of payment stays open.",
  source: "92",
});
add("ads", "agent:advertising", "agents", {
  name: "Advertising", icon: "megaphone", book: 1,
  kids: ["items", "vision"],
  goal: "Turn verified product facts into campaign material the owner can review and measure.",
  check: "The owner can trace each claim, approve the exact creative and review results.",
  source: "84",
});
add("storefront", "agent:storefront-conversion", "agents", {
  name: "Storefront & Conversion", icon: "store", badge: "Separate draft", book: 1,
  kids: ["items", "vision"],
  goal: "Make products easier to understand online and check whether a proposed change helps shoppers.",
  check: "Verify a product page change independently before treating it as ready.",
  source: "108",
});

// Technologies
add("tech", "", null, {
  name: "Technologies", icon: "layers", book: 6,
  kids: ["invoice", "scanner", "models", "datasync", "coordination", "monitoring", "signin"], related: ["vision"],
  goal: "Build shared capabilities once and show exactly where staff depend on them.",
  check: "Trace each capability to the workflows it supports and test what happens when it fails.",
  source: "PRODUCT.md",
});
add("invoice", "model:invoice-extraction", "tech", {
  name: "Invoice capture", icon: "scan-text", book: 3, frame: "2873-90094",
  kids: ["capture", "review"], related: ["newpurchase", "vision"],
  goal: "Turn a supplier invoice into editable lines while keeping the original image available for review.",
  check: "A hard-to-read quantity remains editable before stock is posted.",
  source: "lib/threadflo/purchase-invoice-scan.ts",
});
add("scanner", "capability:barcode-scanning", "tech", {
  name: "Barcode scanning", icon: "scan-barcode", book: 3, frame: "3022-2431",
  kids: ["jobs", "cart", "pieces"],
  goal: "Use one scan to find the correct job or piece in the task staff are doing.",
  check: "Test a real phone. Scanning a Production job opens that job. A Sales scan must still let staff confirm the right piece.",
  source: "docs/release/approved-barcode-scanner/README.md",
});
// The next three came from the second HQ. Their component ids are permanent.
add("models", "technology:models", "tech", {
  name: "AI models", icon: "layers", book: 1,
  kids: ["vision", "match", "attributes"],
  goal: "Choose a model for each job using accuracy, response time and cost.",
  check: "Compare two models on the same unseen questions. Check incorrect answers and refusals.",
  source: "115",
});
add("datasync", "technology:sync", "tech", {
  name: "Data sync", icon: "refresh-cw", book: 6,
  kids: ["connections", "sync", "zoho"],
  goal: "Keep records consistent when external systems or the network are unavailable.",
  check: "Replay a Shopify update twice, then disconnect it and check local sales.",
  source: "123",
});
add("coordination", "technology:agents", "tech", {
  name: "Agent coordination", icon: "bot", book: 8,
  kids: ["ops", "help", "cash"],
  goal: "Give each agent a clear task and keep its actions inside the approved scope.",
  check: "Trace a single task from the founder request through review and a retry.",
  source: "116",
});
add("monitoring", "module:observability", "tech", {
  name: "Monitoring & reliability", icon: "activity", book: 6,
  goal: "Review errors, signals and support issues.",
  check: "Reproduce one failure, link it to a fix and show a successful retry with the same context.",
  source: "lib/observability/model.ts",
});
add("signin", "infra:supabase-auth", "tech", {
  name: "Sign-in & permissions", icon: "shield-check", book: 6,
  goal: "Keep each business’s information available only to authorised members.",
  check: "Verify that users in two isolated test businesses see only their own records.",
  source: "lib/server/auth.ts",
});

// Intelligence
add("intelligence", "module:intelligence", null, {
  name: "Intelligence", icon: "lightbulb", book: 1,
  kids: ["internal", "external", "vision", "comms", "decisions"],
  goal: "Explore what the business data can explain.",
  check: "Trace one stock answer to source rows and show where missing inputs change the answer.",
  source: "lib/intelligence/capabilities.ts",
});
add("internal", "model:internal-intelligence", "intelligence", {
  name: "Internal intelligence", icon: "brain", book: 1,
  kids: ["ask", "reports", "insights"],
  goal: "Explain business outcomes through profiles traceable to their source records.",
  check: "Trace one product profile to its sources and preserve what is unknown.",
  source: "docs/INTELLIGENCE_TWO_TRACK_ARCHITECTURE_20261106.md",
});
add("ask", "workflow:intelligence.ask", "internal", {
  name: "Ask", icon: "message-circle-question", book: 1,
  goal: "Explain each answer using the same records that staff can inspect.",
  check: "Ask about available stock and compare the answer with inventory and reservations.",
  source: "lib/intelligence/ask.ts",
});
add("reports", "workflow:intelligence.reports", "internal", {
  name: "Reports", icon: "chart-column", book: 1,
  goal: "Keep report totals reproducible for a fixed date range.",
  check: "Reopen a saved report after another sale and compare its export with the original.",
  source: "lib/intelligence/reports.ts",
});
add("insights", "workflow:intelligence.insight-evaluation", "internal", {
  name: "Insight evaluation", icon: "radar", book: 1,
  goal: "Show actionable findings only when the underlying records support them.",
  check: "Compare every enabled rule against examples just above and below its threshold.",
  source: "lib/server/intelligence-insights.ts",
});
// External, communication and decision intelligence came from the second HQ.
add("external", "intelligence:external", "intelligence", {
  name: "External intelligence", icon: "search-check", book: 1,
  kids: ["competitors", "geography", "signals"],
  goal: "Understand what buyers and competitors are doing outside the shop.",
  check: "Compare a buyer question with the product page and show what the evidence cannot tell us.",
  source: "96",
});
add("competitors", "intelligence:competitors", "external", {
  name: "Competitors", icon: "store", badge: "Planned", book: 1,
  goal: "See which comparable products changed in price, availability or presentation.",
  check: "Compare two captures of the same cap and separate a sale price from a permanent change.",
  source: "109",
});
add("geography", "intelligence:geography", "external", {
  name: "Local demand", icon: "map-pin", book: 1,
  goal: "Understand where customers buy and where deliveries struggle.",
  check: "Compare two PIN codes with different delivery histories and explain when district data is too coarse.",
  source: "97",
});
add("signals", "intelligence:signals", "external", {
  name: "Buyer questions & trends", icon: "message-circle-question", book: 1,
  goal: "Find repeated questions buyers cannot answer from the catalogue.",
  check: "Check whether several independent buyers ask about cap fit after duplicate posts are removed.",
  source: "93",
});
add("vision", "module:vision", "intelligence", {
  name: "Visual intelligence", icon: "scan-eye", book: 1,
  kids: ["match", "attributes", "categories"], related: ["items"],
  goal: "Compare product photos and describe visible details while making uncertain matches easy to review.",
  check: "Check similar designs, different colourways and inconclusive photos separately.",
  source: "115",
});
add("match", "model:visual-matching", "vision", {
  name: "Visual matching", icon: "images", book: 1,
  related: ["items"],
  goal: "Find an existing design across photos without treating a similar item as an exact match.",
  check: "Measure correct matches and false matches on an independent set of photos.",
  source: "docs/vision/JEV_DESIGN_MATCH_EXPERIMENT.md",
});
add("attributes", "model:garment-attributes", "vision", {
  name: "Garment attributes", icon: "tags", book: 1,
  related: ["items"],
  goal: "Suggest only the details a reviewer can verify from the garment image.",
  check: "If the back of the garment is hidden, leave those details unknown.",
  source: "docs/GARMENT_WORKER.md",
});
add("categories", "intelligence:categories", "vision", {
  name: "Cap categories", icon: "boxes", book: 1,
  related: ["items"],
  goal: "Help staff identify the type of cap without guessing uncertain details.",
  check: "Test a baseball cap and a flat cap with unfamiliar photos and inspect the mistakes.",
  source: "115",
});
add("comms", "intelligence:communications", "intelligence", {
  name: "Communication intelligence", icon: "messages-square", book: 1,
  kids: ["whatsapp", "help"],
  goal: "Find unanswered questions, missed sales and requests for unavailable items.",
  check: "Show a size request followed later by a stockout reply. Compare it with an in-stock reply.",
  source: "88",
});
add("decisions", "intelligence:decisions", "intelligence", {
  name: "Decision intelligence", icon: "list-checks", badge: "Planned", book: 1,
  kids: ["reorder", "assortment"],
  goal: "Combine shop records and outside evidence to explain a decision.",
  check: "Decide whether to reorder one cap. Remove the sales history and check that the answer changes.",
  source: "125",
});
add("reorder", "intelligence:reorder", "decisions", {
  name: "Reordering", icon: "refresh-ccw", badge: "Planned", book: 1,
  related: ["stock"],
  goal: "Tell the owner when to consider ordering more of a product.",
  check: "Compare sales, remaining stock, pending deliveries and demand for one colourway.",
  source: "125",
});
add("assortment", "intelligence:assortment", "decisions", {
  name: "Assortment & pricing", icon: "tags", badge: "Planned", book: 1,
  goal: "Decide which variants deserve shelf space and when to reconsider a price.",
  check: "Compare two similar caps and show how the answer changes without a comparable competitor price.",
  source: "125",
});

// Integrations. Someone else's system, or the shop's own machines.
add("integrations", "", null, {
  name: "Integrations", icon: "plug", book: 6,
  kids: ["zoho", "tally", "shopify", "razorpay", "whatsappapi", "printing", "bridge"],
  goal: "Show which outside systems Threadflo depends on and whether each one is connected and delivering.",
  check: "For each integration, check the connection, the last delivery and what happens when it fails.",
  source: "docs/bridge/README.md",
});
add("zoho", "integration:zoho-books", "integrations", {
  name: "Zoho Books", icon: "landmark", book: 6, frame: "2973-99298",
  kids: ["sync", "accounting"],
  goal: "Keep accepted documents consistent with the connected books.",
  check: "The receiving company matches the intended account. Read back a test voucher and reconcile amounts.",
  source: "docs/bridge/IMPLEMENTATION_STATUS.md",
});
// No founder has written a goal for the next four. Nobody else may write one for them.
const goalNeeded = { goal: null, badge: "Goal needed", check: "Write the goal, then check a live connection.", book: 6 };
add("tally", "integration:tally", "integrations", {
  ...goalNeeded, name: "Tally", icon: "landmark", frame: "2973-98965",
  kids: ["sync"], related: ["accounting", "bridge"],
  source: "docs/integrations/research/tally-zoho/README.md",
});
add("shopify", "integration:shopify", "integrations", {
  ...goalNeeded, name: "Shopify", icon: "shopping-cart",
  kids: ["stock"],
  source: "docs/integrations/research/shopify-razorpay/README.md",
});
add("razorpay", "integration:razorpay", "integrations", {
  ...goalNeeded, name: "Razorpay", icon: "credit-card",
  source: "docs/integrations/research/shopify-razorpay/README.md",
});
add("whatsappapi", "integration:whatsapp", "integrations", {
  ...goalNeeded, name: "WhatsApp", icon: "message-circle",
  kids: ["whatsapp"],
  source: "docs/communications/README.md",
});
add("printing", "workflow:bridge.printing", "integrations", {
  name: "Printers & labels", icon: "printer", book: 6, frame: "2973-98493",
  related: ["device", "bridge"],
  goal: "Send a label to the intended printer and make a failed job recoverable.",
  check: "Retry a failed job and account for each printed label.",
  source: "docs/bridge/README.md",
});
add("bridge", "module:bridge", "integrations", {
  name: "Shop computer (Bridge)", icon: "monitor", badge: "Unfinished", book: 6, frame: "2973-98493",
  kids: ["device"], related: ["connections", "printing", "sync"],
  goal: "Connect the shop’s desktop, printers and accounting system so staff can trace every print or sync request.",
  check: "Prove a print and an accounting delivery on the intended setup, then retry without duplication.",
  source: "components/bridge/desktop/PreviewWorkspace.tsx",
});

const repository = "https://github.com/Mady356/threadflo/";
const reviewed = repository + "blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/";

export function journeyReferences({ frame, source }: Journey) {
  const refs: { label: string; href: string }[] = [];
  if (frame) refs.push({
    label: "Figma · " + frame.replace("-", ":"),
    href: "https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=" + frame,
  });
  if (source) refs.push(/^\d+$/.test(source)
    ? { label: "PR #" + source, href: repository + "pull/" + source }
    : { label: "GitHub", href: reviewed + source });
  return refs;
}
