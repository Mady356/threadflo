import { atlas } from "./atlas";
import { getNode } from "./graph";
import { JOURNEYS, journeyByComponent } from "./journeys";
import { purchaseAudit, type PurchaseAudit } from "./purchase-audit";

// Editorial snapshots only. No assessment, progress, approval or execution writes.
export type Audit = Omit<PurchaseAudit, "score"> & {
  score?: 2 | 3;
  group: string;
  kind: "Journey" | "Reference" | "Decision";
};
const repo = "https://github.com/Mady356/threadflo/blob/";
const candidate = repo + "8e2c76fa6f08dac70f162430c4d07a3e70c59009/";

type Finding = Omit<Audit, "kind" | "requirement">;
const reviews: Record<string, Finding> = {
  modules: {
    group: "Threadflo", score: 3, headline: "One piece from receipt to return",
    observed: "The staging rehearsal used three test pieces. Stock and accounts balanced after purchase, job work, sale and return.",
    gap: "The newer #124 report records 31 merchant-day and 21 interruption checks passing on 40904452. The external ledger still needs independent confirmation.",
    action: "Run one cap through purchase, job issue, receipt, sale and return on one candidate. Reopen after each retry and reconcile barcodes, locations, cash, credit and accounting events against a hand count.",
    sources: [
      ["Connected rerun · #124", repo + "194a9db325e18ce7fad844d19a8e3627ba2f56a4/docs/release/unified-integration/README.md"],
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "PRODUCT.md"],
    ],
  },
  production: {
    group: "Production", score: 3, headline: "Account for every piece",
    observed: "A local run counted 32 purchased, six sold, one with a worker and 25 on hand across six completed jobs.",
    gap: "Partial receipts, corrections and competing staff actions need one connected run. The faster conflict responses are on #127.",
    action: "Repeat the hand count with a partial delivery, a correction and two simultaneous attempts to receive. Require one receipt and one movement per returned piece.",
    sources: [
      ["Review evidence", candidate + "docs/release/interruption-safety.md#L75"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/threadflo/production/ProductionWorkspace.tsx"],
    ],
  },
  jobs: {
    group: "Production", score: 3, headline: "One piece, one worker",
    observed: "The original review traced a partial return to its worker. On #127, a second issue of the same piece was refused in 0.1 seconds after an earlier 60-second wait.",
    gap: "The two-person test uses a separate branch. Branch permissions and the losing draft need checking together.",
    action: "Open one piece in two job drafts with different workers. Submit together. Check one slip, one holder, a recoverable losing draft and no cross-branch access.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L289"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/production/ProductionWorkspace.tsx"],
    ],
  },
  issue: {
    group: "Production", score: 3, headline: "Preserve the handoff slip",
    observed: "Local drafts kept instructions and source quantities for work from one or two orders.",
    gap: "A saved slip alone cannot show that the worker received the right material.",
    action: "Issue two lines from distinct orders. Interrupt confirmation and reopen the slip. Compare every code, rate, quantity and instruction with the original, including the printable version.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L89"],
      ["Local test", candidate + "scripts/production-planning-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/production/JobIssueComposer.tsx"],
    ],
  },
  follow: {
    group: "Production", score: 2, headline: "Ready still needs a receipt",
    observed: "In a provider simulation, a worker marked work ready while staff retained control of physical receipt.",
    gap: "A late reply could refer to either of two jobs. Some shops use no messaging integration.",
    action: "Give the worker two overdue jobs. Record one ready manually, then replay an ambiguous message and a quoted update. Preserve the due list and all stock until staff receive the goods.",
    sources: [
      ["Review evidence", candidate + "docs/communications/README.md#L16"],
      ["Candidate source", candidate + "components/threadflo/production/JobListCard.tsx"],
    ],
  },
  productionorders: {
    group: "Production", score: 3, headline: "A plan must leave stock alone",
    observed: "A signed-in local run created single, batch and stock plans. The isolated SQL rerun confirmed that planning moves no stock and retry preserves the plan.",
    gap: "An edit after issuing part of a batch could duplicate demand or lose its original order.",
    action: "Start two orders in one batch. Issue part of the first, revise the second and refresh. Compare the open demand, issued totals and source links. Planning alone must move nothing.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L98"],
      ["Local test", candidate + "scripts/production-planning-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/production/ProductionOrders.tsx"],
    ],
  },
  customerwork: {
    group: "Production", score: 3, headline: "Keep customer requirements separate",
    observed: "A local test traced five finished pieces in one batch back to two customer orders.",
    gap: "The evidence stops short of a changed customer request after delivery begins.",
    action: "Deliver one of five pieces. Change an unstarted size for only the second order. Verify the issued piece, original promise, open quantities and customer-specific instructions.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L291"],
      ["Candidate source", candidate + "components/threadflo/production/FulfilmentDemandPlan.tsx"],
    ],
  },
  stockwork: {
    group: "Production", score: 2, headline: "Planned stock is unavailable",
    observed: "A four-set plan left inventory unchanged in a local check.",
    gap: "The test ends before partial output becomes sellable.",
    action: "Plan four units, accept two and hold one for inspection. Check the Sales picker after each step. Only two may be sold. Trace the last unit still with the worker.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L98"],
      ["Local test", candidate + "scripts/production-planning-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/production/DirectDemandPlan.tsx"],
    ],
  },
  transfers: {
    group: "Production", score: 3, headline: "Stop competing moves",
    observed: "Local evidence covers partial arrivals. On #127, one move won against another move and a sale in 0.23 seconds. The piece stayed in one location.",
    gap: "The candidate still needs that concurrency check with a real branch split.",
    action: "Use separate source and destination sessions. Race a transfer with a sale and another transfer. Compare custody, in-transit quantity and the refused attempts after retry.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L87"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/production/TransferWorkspace.tsx"],
    ],
  },
  dispatch: {
    group: "Production", score: 3, headline: "Eight metres in transit",
    observed: "A local dispatch left 32 metres in the source godown and eight in transit.",
    gap: "A piece race does not establish what happens to a disputed length of fabric.",
    action: "Dispatch eight of 40 metres, interrupt the response and try to sell 33 at source. Verify one dispatch, 32 remaining and zero new sellable metres at destination.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L242"],
      ["Local test", candidate + "scripts/production-transfer-intent-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/production/TransferWorkspace.tsx"],
    ],
  },
  arrived: {
    group: "Production", score: 3, headline: "Keep a discrepancy open",
    observed: "Local checks covered partial and final arrivals, discrepancy reporting and retries with manual codes.",
    gap: "A manually entered code skips camera handling and repeat scans.",
    action: "Receive two of three labels. Scan one twice and report the missing third. Reopen in both locations and finish the transfer. Reconcile each label once and preserve the discrepancy history.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L244"],
      ["Candidate source", candidate + "components/threadflo/production/TransferPieceArrival.tsx"],
    ],
  },
  jobreceive: {
    group: "Production", score: 3, headline: "Only one receipt can win",
    observed: "A local receipt kept ten output barcodes across two locations. On #127, three two-screen races each produced one receipt.",
    gap: "The earlier single-receipt rule and the later partial and combined screens need a shared acceptance decision.",
    action: "Document which partial and combined paths the owner accepts. Rehearse a partial return and a material-only return, then race final receipt. Count output, remaining work and outstanding pay.",
    sources: [
      ["Isolated checks", candidate + "scripts/production-planning-tests.ts"],
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L88"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/production/JobReceive.tsx"],
    ],
  },
  selectissue: {
    group: "Production", score: 2, headline: "One return across two slips",
    observed: "The isolated SQL suite kept one receipt per issue, rolled back a conflict on the second source and prevented duplicate stock on replay.",
    gap: "The fixture does not establish isolation when a slip changes on another screen.",
    action: "Select two issues for one worker. Close one elsewhere before confirmation. Require a clear review of the stale slip. Verify attribution per source and reject any other worker’s slip.",
    sources: [
      ["Isolated checks", candidate + "scripts/production-planning-tests.ts"],
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L88"],
      ["Candidate source", candidate + "components/threadflo/production/MultiIssueReceive.tsx"],
    ],
  },
  reconcile: {
    group: "Production", score: 3, headline: "Separate accepted and held pieces",
    observed: "A local regression kept nine accepted pieces separate from one on hold and left shortages visible.",
    gap: "The release of the held piece could change both availability and worker pay.",
    action: "Receive nine good pieces and one on hold. Release the last one twice. Check ten available, a single payable adjustment under the agreed rate and no outstanding material.",
    sources: [
      ["Review evidence", candidate + "docs/design-review/production-completion/test-results/production-regression.log#L5-L8"],
      ["Candidate source", candidate + "components/threadflo/production/IncrementalReceive.tsx"],
    ],
  },
  sales: {
    group: "Sales", score: 3, headline: "Close the loop on cash and credit",
    observed: "A staging sale and return reconciled to ₹75 collected and ₹75 in store credit. Separate #127 records reconcile ₹7,200 collected and ₹900 credited.",
    gap: "A mixed order still needs one trace through production, partial handover and return.",
    action: "Sell one ready cap and one custom item with a shared advance. Deliver separately and return the ready item. Reconcile invoices, advance, cash, balance, credit and remaining work.",
    sources: [
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesNavigator.tsx"],
    ],
  },
  sell: {
    group: "Sales", score: 3, headline: "Which price should staff honour?",
    observed: "On #127 an owner could issue a ₹450 cart after the price rose to ₹500. The return correctly credited ₹450.",
    gap: "The original sale price is clear. Whether an owner or manager should see a warning before issue is undecided.",
    action: "Record the owner’s policy for stale prices. Compare owner, manager and staff carts at ₹450 after a change to ₹500. Require an explicit decision where policy calls for it and credit only the invoiced amount.",
    sources: [
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesHome.tsx"],
    ],
  },
  cart: {
    group: "Sales", score: 3, headline: "Scanning requires a stock choice",
    observed: "The scanner check left the cart empty on cancel and added one line after confirmation.",
    gap: "The browser check does not test worn labels, a phone camera or an item reserved elsewhere.",
    action: "Scan two sizes sharing a design, cancel once, then choose one exact available piece. Reserve it elsewhere. Confirm the cart cannot sell it silently or substitute the other size.",
    sources: [
      ["Isolated checks", candidate + "scripts/sales-v2-variant-tests.ts"],
      ["Review evidence", candidate + "docs/release/approved-barcode-scanner/operational-integration.md#L26"],
      ["Local test", candidate + "scripts/sales-v2-cart-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/sales/ExactPieceSelectionRow.tsx"],
    ],
  },
  checkout: {
    group: "Sales", score: 3, headline: "One invoice after a lost reply",
    observed: "Two sales of the last cap produced one invoice. The #127 run also recovered a browser killed during final confirmation.",
    gap: "The full midnight path from an open cart to invoice, payment and ledger needs the same candidate.",
    action: "Open before midnight in India, confirm after midnight on a UTC device, then lose the response. Reopen and compare the issue date and one payment, invoice and accounting event.",
    sources: [
      ["Review evidence", candidate + "docs/release/interruption-safety.md"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesCheckout.tsx"],
    ],
  },
  orders: {
    group: "Sales", score: 3, headline: "Reconcile an order after a change",
    observed: "An earlier local run traced two orders through one production batch, two invoices and two handovers.",
    gap: "The newer #124 trial retained three invoiced pieces and recorded one cancellation across three attempts. A changed mixed order still needs a check with a nonzero advance.",
    action: "Verify the revised quantity controls against the design. Resume the interrupted edit, cancel only the outstanding line and check the reservation release and remaining advance without dropping assertions.",
    sources: [
      ["Connected rerun · #124", repo + "194a9db325e18ce7fad844d19a8e3627ba2f56a4/docs/release/unified-integration/README.md"],
      ["Review evidence", candidate + "docs/sales-v2/test-results.md#L66"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesOrders.tsx"],
    ],
  },
  promise: {
    group: "Sales", score: 2, headline: "Keep dates and specifications",
    observed: "The earlier review opened Make and Source options and tied production to original demand.",
    gap: "A changed date or custom measurement could disappear after draft recovery.",
    action: "Save ready, make and source lines. Revise one date and one measurement, disconnect and reopen. Compare the customer promise, worker instructions and unchanged lines.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L74"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesOrders.tsx"],
    ],
  },
  fulfil: {
    group: "Sales", score: 3, headline: "Invoiced and handed over are different",
    observed: "An isolated SQL run split five items into three then two and applied a ₹3,000 advance as ₹2,000 and ₹1,000 without recording cash twice.",
    gap: "The combined path does not prove that an interrupted pickup keeps the remaining item available to its customer.",
    action: "Invoice two items, hand over one and lose the reply. Reopen and deliver only the second. Check two distinct handovers and a single application of the advance.",
    sources: [
      ["Isolated checks", candidate + "scripts/sales-v2-fulfilment-tests.ts"],
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L78"],
      ["Candidate source", candidate + "components/threadflo/sales/OrderPhysicalHandover.tsx"],
    ],
  },
  exchanges: {
    group: "Sales", score: 2, headline: "Verify the replacement balance",
    observed: "The local review traced original pieces to refunds and credit. #127 also kept a damaged return off sale.",
    gap: "The full higher-priced replacement and final payment need one reproducible trace.",
    action: "Return a ₹450 piece against its source and replace it with a ₹500 piece. Collect ₹50. Retry, then reconcile the original, replacement, tender, stock and zero residual credit.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L102"],
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesExchange.tsx"],
    ],
  },
  condition: {
    group: "Sales", score: 2, headline: "Damage keeps an item off sale",
    observed: "On #127 a damaged piece from a two-piece sale stayed on hold. The customer received ₹450 and the invoice remained confirmed.",
    gap: "Release from inspection and the Sales picker still need checking on the candidate.",
    action: "Return one damaged and one good piece. Search both in Sales before and after authorised inspection. Check each stock transition and preserve the original return decision.",
    sources: [
      ["Separate trial · #127", repo + "6da7407bac8b138a66eddfb3cb1af8c2b9ccb901/" + "docs/reliability/merchant-correctness-v4/README.md#L86-L134"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesReturns.tsx"],
    ],
  },
  resolve: {
    group: "Sales", score: 2, headline: "Refund, credit or replacement",
    observed: "Separate local cases recorded a ₹1,050 refund and a ₹1,050 store credit.",
    gap: "The same return must never cover both a refund and a replacement in full.",
    action: "Race a refund and an exchange against a single credit. Reload after a lost reply. Require one resolution, one balance change and a visible explanation of the other attempt.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L102"],
      ["Local test", candidate + "scripts/sales-v2-return-value-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/sales/ReturnSettlement.tsx"],
    ],
  },
  more: {
    group: "More", score: 2, headline: "Find the record behind a change",
    observed: "The local review covered the menu, provider permissions and retry screens.",
    gap: "There is no single walkthrough from an adjusted balance to the source across all three registers.",
    action: "Start at More after a mixed return. Find the invoice, customer credit, worker slip and supplier record. Check that a restricted user sees only permitted links.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L112"],
      ["Candidate source", candidate + "components/threadflo/More.tsx"],
    ],
  },
  records: {
    group: "More", headline: "Navigation is only the first step",
    observed: "More links to Sales invoices, Purchase records and Production records.",
    gap: "A working menu cannot prove a correction reopens the right original.",
    action: "Use the same human-readable reference in two branches. Open each register, follow a correction and return. Verify the branch and document IDs stay fixed without creating another posting.",
    sources: [
      ["Review evidence", candidate + "components/threadflo/More.tsx#L19"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/threadflo/More.tsx"],
    ],
  },
  salesrecords: {
    group: "More", score: 3, headline: "Show the actual outstanding amount",
    observed: "The historical review followed two invoices and three advances through history recovery.",
    gap: "A partial return can affect outstanding and paid filters differently.",
    action: "Part-pay an invoice, credit one piece and collect the remainder. Check each filter, the customer account and all original payment links after refresh.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L216"],
      ["Candidate source", candidate + "components/threadflo/sales/SalesInvoiceIndex.tsx"],
    ],
  },
  productionrecords: {
    group: "More", score: 3, headline: "Reopen the exact job",
    observed: "The local review covered saved orders, issues, transfers and worker history.",
    gap: "Cross-branch navigation after a role or location change needs evidence.",
    action: "Open a job from its worker, then follow the transfer and receipt. Switch branches and revoke access. Reopen the same links and check restricted details are unavailable.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L68"],
      ["Candidate source", candidate + "components/threadflo/production/ProductionRecords.tsx"],
    ],
  },
  masters: {
    group: "More", score: 2, headline: "One identity across all directories",
    observed: "Local imports of items, suppliers and customers persisted after a fresh sign-in.",
    gap: "The sample covers only three directories. It leaves employee and job worker identity open.",
    action: "Create similar names across all five directories. Edit one record in each, repeat the import and compare source IDs, history and duplicate warnings.",
    sources: [
      ["Review evidence", candidate + "docs/release/pilot-rc-5f509e81/merchant-customer-readiness-results.md#L10"],
      ["Candidate source", candidate + "components/threadflo/Masters.tsx"],
    ],
  },
  items: {
    group: "More", score: 3, headline: "Keep each colourway distinct",
    observed: "A later receipt brought Olive to ten and left Rust at six. Both quantities matched the movement ledger.",
    gap: "Historical stock without an identified variant can distort an otherwise correct count.",
    action: "Combine a labelled Olive receipt with older unassigned stock. Verify separate variant totals in Items, Sales and history. Leave unassigned stock explicit until reviewed.",
    sources: [
      ["Colourway ledger", candidate + "docs/release/staging-reconcile/variants/reconciliation.json#L29-L47"],
      ["Candidate source", candidate + "app/more/products/page.tsx"],
    ],
  },
  customers: {
    group: "More", score: 3, headline: "Keep the balance with the right person",
    observed: "A local owner reopened a duplicate match, saved a note and reached the invoice.",
    gap: "Shared contact information can join two different customers during an exchange.",
    action: "Create two customers with a shared phone. Exchange an item for one and edit the other. Check that only the correct account gets the credit and retains the source invoice.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L274"],
      ["Candidate source", candidate + "components/threadflo/Customers.tsx"],
    ],
  },
  employees: {
    group: "More", headline: "A directory role is separate from access",
    observed: "The employee fixture specifies branch-specific roles.",
    gap: "A directory record alone cannot demonstrate what a signed-in employee may do.",
    action: "Reassign a test employee without altering sign-in grants. Inspect prior attribution, then change access explicitly and verify both branches after refresh.",
    sources: [
      ["Review evidence", candidate + "scripts/integration/v3-employee-master.cjs#L1"],
      ["Candidate source", candidate + "app/more/staff/page.tsx"],
    ],
  },
  workers: {
    group: "More", score: 3, headline: "Recover a worker payment once",
    observed: "A local check applied a ₹500 advance to ₹1,200 of work and recovered a ₹700 receipt after a lost reply.",
    gap: "Worker statements after a quantity correction need separate verification.",
    action: "Retry the ₹700 payment. Correct the accepted output and inspect the worker statement. Keep the original advance and payment and show only the agreed adjustment.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L9"],
      ["Candidate source", candidate + "app/more/karigars/page.tsx"],
    ],
  },
  suppliers: {
    group: "More", score: 3, headline: "Retain the original supplier",
    observed: "The local owner changed tax details, reopened the supplier and found an existing match.",
    gap: "Later contact edits could obscure what was on a historical invoice.",
    action: "Edit the current supplier and reopen a previous purchase. Locate its return, verify the original document and compare the current supplier balance with its linked credit.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L210"],
      ["Candidate source", candidate + "app/more/suppliers/page.tsx"],
    ],
  },
  inventory: {
    group: "More", score: 3, headline: "Stock needs one source of truth per item",
    observed: "Three pieces agreed across staging history, stock and Sales. The candidate also records a choice of stock authority for mapped Shopify variants.",
    gap: "A second source can duplicate availability when the same sale arrives twice.",
    action: "Compare a standalone shop with one mapped online variant. Replay the same order twice, reserve one unit and transfer another. Check available quantity against the selected authority at each step.",
    sources: [
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/threadflo/Godowns.tsx"],
    ],
  },
  locations: {
    group: "More", score: 3, headline: "A location rename must preserve custody",
    observed: "A local test added an empty godown and renamed another without changing stock or movement counts.",
    gap: "In-transit stock was outside that check.",
    action: "Rename the destination during a transfer. Reopen by stable location ID and receive once. Check source, destination and in-transit counts alongside the original dispatch.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L234"],
      ["Candidate source", candidate + "components/threadflo/Godowns.tsx"],
    ],
  },
  movements: {
    group: "More", score: 3, headline: "Later deliveries now reconcile by colour",
    observed: "The later reconciliation recorded four more Olive units against Olive itself. Both stock and movement history showed ten Olive and six Rust.",
    gap: "The older design-level warning is resolved in this example. A partial return across locations still needs the same comparison.",
    action: "Receive four more Olive units, move two and return one. Trace the exact variant and location for every event. Require nine Olive, six Rust and no extra design-level movement.",
    sources: [
      ["Colourway ledger", candidate + "docs/release/staging-reconcile/variants/reconciliation.json#L29-L47"],
      ["Candidate source", candidate + "components/threadflo/StockMovementHistory.tsx"],
    ],
  },
  connections: {
    group: "More", score: 2, headline: "Connection health and delivery differ",
    observed: "Staging opened Accounting and Bridge settings with zero paired computers.",
    gap: "An empty setup says little about pending or failed work on an active connection.",
    action: "Pair a simulated device and queue two documents. Disconnect during one delivery. Verify that each document retains its state and only the unresolved one needs attention.",
    sources: [
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/threadflo/MoreConnections.tsx"],
    ],
  },
  accounting: {
    group: "More", score: 2, headline: "Four events still need voucher proof",
    observed: "Four staging accounting events matched their source documents.",
    gap: "The external company and balances were outside that rehearsal.",
    action: "Prepare an isolated provider fixture for purchase, sale, payment and return. Match company, reference, date, tax and amount per event. Require separate external read-back evidence before sign-off.",
    sources: [
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Local test", candidate + "scripts/zoho-bridge-tests.ts"],
      ["Candidate source", candidate + "components/threadflo/Connections.tsx"],
    ],
  },
  device: {
    group: "More", score: 2, headline: "Which desktop owns the printer?",
    observed: "The staging check rendered an empty device list. An earlier hosted observation recorded a paired desktop heartbeat.",
    gap: "These observations came from different environments and do not show printer ownership after a disconnect.",
    action: "Simulate two paired desktops with different printers. Take one offline, let its heartbeat expire and check that its work never silently switches machines.",
    sources: [
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "app/more/settings/bridge/page.tsx"],
    ],
  },
  bridge: {
    group: "Bridge", headline: "Trace a request beyond pairing",
    observed: "Earlier Bridge 0.5.0 evidence covers a paired Windows upgrade and VM checks. The staging walk opened settings with no paired device.",
    gap: "The intended release has no complete trace through a physical printer and an external test company.",
    action: "Build a controlled queue replay with distinct device and company IDs. Record the expected label and voucher. Reserve physical output and independent company read-back for supervised acceptance.",
    sources: [
      ["Staging review · #106", "https://github.com/Mady356/threadflo/pull/106"],
      ["Windows VM checks", candidate + "docs/bridge/IMPLEMENTATION_STATUS.md"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "components/bridge/desktop/PreviewWorkspace.tsx"],
    ],
  },
  printing: {
    group: "Bridge", score: 2, headline: "A queued job is only the first half",
    observed: "A simulated desktop kept the selected labels and created one reprint job when two requests raced.",
    gap: "A printer can disconnect after printing but before acknowledging. The queue alone cannot establish output.",
    action: "Interrupt the printer simulator before and after acknowledgement. Compare requested label IDs and attempts. Leave uncertain output for staff inspection before a deliberate reprint.",
    sources: [
      ["Review evidence", candidate + "docs/implementation/2026-11-27-v3/parity/verification.md#L10"],
      ["Candidate source", candidate + "docs/bridge/README.md"],
    ],
  },
  sync: {
    group: "Bridge", score: 2, headline: "Read back before retrying",
    observed: "Provider fixtures exposed mapping issues and let staff retry an original job. The candidate also exercised simulated Tally downtime.",
    gap: "A timeout after external acceptance could produce a duplicate voucher.",
    action: "Simulate an accepted voucher with a lost response. Look up the original company and reference before retrying. Reconcile one voucher and hold ambiguous matches for review.",
    sources: [
      ["Zoho fixture", candidate + "scripts/zoho-bridge-tests.ts"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
      ["Candidate source", candidate + "docs/bridge/IMPLEMENTATION_STATUS.md"],
    ],
  },
  whatsapp: {
    group: "Agents", score: 2, headline: "A message cannot receive stock",
    observed: "The test provider marked ten pieces ready without changing stock. The communications checks also distinguish unanswered enquiries from actual stockouts.",
    gap: "Delivery is simulated. A late or ambiguous message may describe the wrong job.",
    action: "Replay a quoted reply, a duplicate and an ambiguous update across two jobs. Verify explicit matching, one update and zero inventory changes. Repeat manual receipt with messaging disabled.",
    sources: [
      ["Provider simulation · #88", repo + "c57feee968e63fc5933baeda922caf8fa3b961c2/" + "docs/communications/README.md"],
      ["Local checks", candidate + "scripts/communications-tests.ts"],
      ["Candidate source", candidate + "docs/communications/README.md"],
    ],
  },
  help: {
    group: "Agents", score: 2, headline: "Every customer claim needs a source",
    observed: "A local staff member could copy a reviewed product reply and reopen the underlying sources.",
    gap: "Reviewed product facts cannot establish current availability or a delivery promise.",
    action: "Ask for a size and delivery date with stale stock and no shipment. Check that the draft states only supported facts, names what is unknown and remains unsent.",
    sources: [
      ["Staff reply evidence", candidate + "docs/intelligence/agent-phase-1.md#L5-L9"],
      ["Candidate source", candidate + "docs/intelligence/agent-phase-1.md"],
    ],
  },
  stock: {
    group: "Agents", score: 2, headline: "A zero count is not a lost sale",
    observed: "The monitor reads stock and dated commitments separately. Its review excludes incomplete history from forecasts.",
    gap: "A single zero observation says nothing about the duration or demand lost.",
    action: "Run three fixtures with zero stock, an explicit unmet order and missing coverage. Count confirmed demand once. Hold replenishment advice until the source history supports it.",
    sources: [
      ["Stock history · #89", repo + "625e7d1f2a8cabbd90fb8ea0d83a3ad625fef3b7/" + "docs/intelligence/product-stock-v3.md"],
      ["Decision review · #125", repo + "4dfbd36a63a200289bd47bac75475cf0ca96f83f/" + "docs/intelligence-decisions/README.md"],
    ],
  },
  ops: {
    group: "Agents", score: 2, headline: "Close only after both lots are verified",
    observed: "The order monitor retained a conflict until fresh evidence covered both affected lots.",
    gap: "The synthetic courier cases cannot prove physical delivery or operational authority.",
    action: "Replay an older update after a new one and omit one lot. Keep the case open until both are verified. Confirm a courier acknowledgement alone cannot close a delivery exception.",
    sources: [
      ["Exception history · #90", repo + "e18fe2136368cb179e12588433b427b4245249f1/" + "docs/intelligence/order-operations-v1.md"],
      ["Source coverage · #89", repo + "625e7d1f2a8cabbd90fb8ea0d83a3ad625fef3b7/" + "docs/intelligence/product-stock-v3.md"],
    ],
  },
  cash: {
    group: "Agents", score: 2, headline: "One bank credit can settle only once",
    observed: "In synthetic reconciliation a competing claim reopened a settlement. The Palitu sample protocol still calls for two courier exports and a matching bank credit.",
    gap: "Real export compatibility and split settlements remain unverified.",
    action: "Create synthetic earlier and later remittance exports for one instalment. Replay repeated rows and one bank credit claimed twice. Require one allocation and a reviewable conflict.",
    sources: [
      ["Reconciliation tests", candidate + "scripts/cash-reconciliation-v2.test.mjs"],
      ["Export requirements · #98", repo + "74d2a67c726df71109826ad1268a5564a663d76d/" + "docs/CASH_V2_PALITU_SAMPLE.md"],
    ],
  },
  ads: {
    group: "Agents", score: 2, headline: "Keep campaign release under owner control",
    observed: "Phase 4 simulated creative production, revoked permissions and competing workers with a fictional product.",
    gap: "A successful render cannot establish merchant approval, paid delivery or sales impact.",
    action: "Generate a mock brief from reviewed facts, revoke one asset and retry. Require the stale version to stop and the revised candidate to await owner review. Keep publishing and spend disabled.",
    sources: [
      ["Pilot simulation · #84", repo + "36521b2f97c0798a6f2d895dd4fdff913808e1bc/" + "docs/THREADFLO_ADVERTISING_PHASE_4.md"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
    ],
  },
  storefront: {
    group: "Agents", headline: "Correct answers can cite the wrong evidence",
    observed: "On #126 the 7B model got 9 of 12 decisions right. Only three included exactly the required evidence.",
    gap: "Reordering unchanged records changed three decisions and ten source sets. Shopper impact is unknown.",
    action: "Rotate evidence order for the same fit, shipping and return questions. Check both the decision and cited facts against a fixed answer key. Use explicit arithmetic for totals and keep the experiment offline.",
    sources: [
      ["Independent test · #126", repo + "961bc4e56afb3db89cca1127049f655c4ab74287/" + "docs/intelligence/storefront-v23/README.md"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
    ],
  },
  invoice: {
    group: "Technologies", score: 2, headline: "Recovery is stronger than extraction accuracy",
    observed: "The local evaluation prepared 24 test documents and retained originals through simulated failures.",
    gap: "The suite does not measure line accuracy on actual supplier photos.",
    action: "Prepare a held-out test with labelled quantities, units, prices and totals. Include skewed and multi-page synthetic invoices. Report errors by field and require review of unreadable lines before posting.",
    sources: [
      ["Review evidence", candidate + "docs/release/ai-pilot-acceptance/invoice.md#L13"],
      ["Candidate source", candidate + "lib/threadflo/purchase-invoice-scan.ts"],
    ],
  },
  scanner: {
    group: "Technologies", score: 3, headline: "Production opens directly, Sales asks",
    observed: "Browser checks opened the matching Production product or job and required Sales staff to choose stock.",
    gap: "The Purchase return entry still misses shared codes. Real phone cameras and damaged labels need separate acceptance.",
    action: "Use one code across Production, Sales and Purchase return. Verify direct Production navigation, a Sales stock choice and an invoice choice for eligible returns. Repeat manually with camera access denied.",
    sources: [
      ["Scan behaviour", candidate + "docs/release/approved-barcode-scanner/operational-integration.md#L25-L26"],
      ["Invoice filter", candidate + "lib/server/purchase-home-search.ts#L8-L22"],
      ["Candidate source", candidate + "docs/release/approved-barcode-scanner/README.md"],
    ],
  },
  vision: {
    group: "Technologies", headline: "Review suggestions before use",
    observed: "The separate cap reliability study supports further investigation of colour and brim suggestions. The artwork result still contains extra labels.",
    gap: "A development comparison does not establish human agreement on Palitu caps or transfer to garments.",
    action: "Separate caps and garments in the evaluation. Compare each proposed attribute with independent human labels by category. Leave uncertain fields empty and require human confirmation.",
    sources: [
      ["Cap study · #115", repo + "653f76d34cd0419d766e9cbc51e99dd1e9273058/" + "docs/vision/reliability/README.md"],
      ["Integration review · #124", candidate + "docs/release/unified-integration/README.md"],
    ],
  },
  match: {
    group: "Technologies", headline: "Similarity cannot establish identity",
    observed: "The matching experiment documents scripted examples. The cap attribute study evaluates a different task.",
    gap: "No accepted human-labelled test establishes the false merge rate for near-identical designs.",
    action: "Split by design family. Compare the same cap in different lighting with another cap differing only in embroidery. Report missed matches, false merges and abstentions. Never merge automatically.",
    sources: [
      ["Review evidence", candidate + "docs/vision/JEV_DESIGN_MATCH_EXPERIMENT.md#L49"],
      ["Cap study · #115", repo + "653f76d34cd0419d766e9cbc51e99dd1e9273058/" + "docs/vision/reliability/README.md"],
      ["Candidate source", candidate + "docs/vision/JEV_DESIGN_MATCH_EXPERIMENT.md"],
    ],
  },
  attributes: {
    group: "Technologies", headline: "Artwork remains experimental",
    observed: "On 14 development photos, conditional prompts reduced extra artwork labels from 74 to 32. Three labels were missed and only four sets matched exactly.",
    gap: "These results use a development sample. Independent human agreement and category-specific quality remain open.",
    action: "Evaluate a fresh set with two independent reviewers. Report extra and missed labels per field and disagreements. Keep artwork off automatic tagging and route optional colour and brim suggestions to review.",
    sources: [
      ["Cap study · #115", repo + "653f76d34cd0419d766e9cbc51e99dd1e9273058/" + "docs/vision/reliability/README.md"],
      ["Candidate source", candidate + "docs/GARMENT_WORKER.md"],
    ],
  },
};

export function journeyAudit(id: string): Audit | undefined {
  const purchase = purchaseAudit(id);
  if (purchase) return { ...purchase, group: "Purchase", kind: "Journey" };
  if (!Object.hasOwn(reviews, id)) return;
  return { ...reviews[id], kind: "Journey", requirement: JOURNEYS[id].goal ?? "" };
}

const referenceQuestions: Record<string, string> = {
  "module:intelligence": "The same product can have an internal sales history and an external price observation. Can staff tell which source supports each claim?",
  "module:observability": "An empty dashboard could mean no errors or missing events. Can a known test failure be followed all the way to recovery?",
  "model:internal-intelligence": "Can the profile preserve conflicting product identities, missing costs and stale stock without filling them in from a competitor listing?",
  "workflow:purchase.invoice-capture": "A recovered upload may still contain a missing page or duplicated line. How will staff spot either problem?",
  "step:purchase.partial-receipt": "Can two users receive the remaining pair at the same time without making the total exceed 30?",
  "step:purchase.return-one": "If a receipt is lost after posting, can the same barcode be credited twice?",
  "step:purchase.return-two-locations": "If only the second location has changed, will the first deduction and the entire credit roll back?",
  "step:purchase.return-unavailable": "Does a newly reserved item remain selected after a refresh, and can staff see why it is unavailable?",
  "step:purchase.return-credit": "Can staff distinguish a credit document attached for reference from a second adjustment to the amount owed?",
  "workflow:purchase.orders": "Would a separate order record solve a recurring supplier problem before an invoice arrives?",
  "step:purchase.order-create": "Who has authority to commit the shop to a quantity and price, and what happens if a promise changes?",
  "step:purchase.order-match": "Should an unfulfilled balance stay open, move to another shipment or close as cancelled?",
  "capability:stock-reservations": "If a cancellation races with invoicing, can a sold unit accidentally become available again?",
  "step:invoice.processing": "Does an uncertain decimal or unit survive as a question, or does it silently change the total?",
  "step:invoice.review": "After correcting one line, can the reviewer still distinguish the extracted value, corrected value and original document?",
  "workflow:inventory.product-search": "Can staff distinguish a design-level total from the quantity immediately available in a single size and location?",
  "workflow:masters.settings": "Can a staff member see or change owner-only settings after a role is revoked during a session?",
  "step:masters.business": "Could switching entities while an edit is open apply one shop’s details to another?",
  "step:masters.naming": "When two new articles would generate the same code, how is the collision resolved without renaming earlier labels?",
  "workflow:vision.garment-analysis": "Which attributes change with lighting or a partial crop even when the underlying garment stays the same?",
  "workflow:intelligence.ask": "Can an answer show the difference between six on hand and four available when two are reserved?",
  "workflow:intelligence.reports": "Does a downloaded report preserve the period, filters and original totals after a correction is posted?",
  "workflow:intelligence.insight-evaluation": "Can a repeated evaluation create a second open finding, or run a rule that is still disabled?",
  "step:intelligence.insight-engagement": "Can the owner distinguish suggestions that were never shown from suggestions someone saw and dismissed?",
  "capability:insight.jobs-overdue": "Does the due date follow the shop’s calendar when a worker returns only part of a job near midnight?",
  "capability:insight.unsold-stock": "Would stock received yesterday be flagged because an earlier batch of the same design sat for months?",
  "capability:insight.slow-movers": "Do nine versus ten available units and two versus three sales produce the expected boundary behaviour?",
  "capability:insight.customer-balances": "How quickly does the alert clear after a settlement, and can a later reversal reopen it with evidence?",
  "capability:insight.supplier-quality": "Which returned units reflect a supplier defect, and which reflect customer preference or a shop error?",
  "capability:insight.return-rate": "What denominator applies when a single original line is exchanged, then partly returned in another period?",
  "capability:action.purchase-delivery": "Will a change to the underlying invoice invalidate an earlier approval for a delivery charge?",
  "capability:action.production-due-date": "What happens if the worker finishes the job while a due-date change is awaiting approval?",
  "integration:accounting.sync": "Does each external voucher carry the right company, tax and source reference after a lost acknowledgement?",
  "integration:zoho-books": "Can an existing provider receipt be identified before resubmission if creation succeeded but the reply was lost?",
  "workflow:observability.support-report": "Can the support team connect a report to the right operation without exposing another shop’s records?",
  "infra:ops-events": "Could a delayed diagnostic write make staff think the payment failed and cause them to submit it again?",
  "infra:operational-commit": "Can the same request key be reused with different quantities after an interrupted confirmation?",
  "infra:background-workers": "Can a slow worker publish an obsolete result after another worker takes over its expired job?",
  "infra:supabase-auth": "Does an already open detail page lose access immediately after the user’s branch membership changes?",
  "infra:intelligence-eval": "Does a paraphrase or missing date lead the planner to select a different calculation without asking for clarification?",
  "infra:vision-benchmark": "Is the same physical cap represented in both development and evaluation photos, inflating apparent accuracy?",
  "infra:outcome-assessments": "Can the review separate an owner accepting advice from actually acting on it and seeing a later result?",
  "entity:product": "Do saved purchases keep the old item identity when two active variants later acquire similar names?",
  "entity:invoice-document": "Does uploading a replacement page preserve prior reviews and stop outdated extraction results overwriting a correction?",
  "entity:insight": "Can staff distinguish a repeat of an old problem from another observation of the same open problem?",
  "entity:proposal": "Can one execution still be traced to the precise evidence and approved revision after a newer suggestion replaces it?",
  "entity:accounting-sync-event": "Does a late acknowledgement update the original attempt without changing the source invoice or posting twice?"
};

// Reference reviews repurpose the existing acceptance criteria. They are not
// fresh runtime evidence. Unapproved supplier-order ideas stay decision-only.
export function componentAudit(id: string): Audit | undefined {
  if (!Object.hasOwn(atlas, id)) return;
  // A map item without a journey review keeps its reference review.
  const journey = journeyByComponent[id];
  const review = journey && journeyAudit(journey.id);
  if (review) return review;
  const entry = atlas[id];
  const decision = entry.proposed;
  const group = /:purchase\.|:invoice\./.test(id) ? "Purchase"
    : /^integration:(shopify|razorpay|whatsapp)$/.test(id) ? "Integrations"
    : /^(integration:|entity:accounting)/.test(id) ? "Bridge"
    : id.startsWith("technology:") ? "Technologies"
    : /^(infra:|module:observability|workflow:observability)/.test(id) ? "Operations"
    : /vision|invoice-document/.test(id) ? "Technologies"
    : /:masters|:inventory|:product/.test(id) ? "More"
    : id === "capability:stock-reservations" ? "Sales" : "Intelligence";
  const sources: Audit["sources"] = entry.sources
    .filter(source => source.href.startsWith("https://github.com/Mady356/threadflo/"))
    .map(({ label, href }) => [label, href]);
  // A proposal whose code sits on an open pull request already links that pull request's files.
  if (decision && !getNode(id)?.planned?.length) sources.push(["Proposal scope", repo + "c13674528074a5291ca3ac9b4e450e8a39ead305/lib/living-map/atlas.ts"]);
  if (id === "model:internal-intelligence" || id === "module:intelligence") {
    sources.push(["Decision experiments · #125", repo + "4dfbd36a63a200289bd47bac75475cf0ca96f83f/docs/intelligence-decisions/README.md"]);
    sources.push(["External signals · #109", repo + "52093848242b2ae6d6a19ed68c4f7fe91906e3c6/docs/external-intelligence/signal-eval.md"]);
  }
  return {
    kind: decision ? "Decision" : "Reference", group,
    requirement: entry.goal ?? entry.overview, observed: entry.proof,
    headline: entry.name,
    // A later addition has no reference question. Its recorded gap stands in.
    gap: referenceQuestions[id] ?? getNode(id)?.gap ?? "",
    action: (decision ? "Prepare an owner decision only. Do not implement this proposal. " : "Use an isolated example. ")
      + entry.next + " " + entry.criteria.join(" "),
    sources,
  };
}

export const reviewFirst = ["original", "returnreview", "jobreceive", "sell", "sync", "storefront"];
export function auditRows(visible: ReadonlySet<string>) {
  const rows = Object.keys(atlas).filter(id => visible.has(id)).map(id => {
    const journey = journeyByComponent[id];
    const rank = reviewFirst.indexOf(journey?.id);
    return { id, name: journey?.name ?? atlas[id].name, audit: componentAudit(id)!, rank };
  });
  return rows.sort((a, b) => (a.rank < 0 ? 99 : a.rank) - (b.rank < 0 ? 99 : b.rank));
}
