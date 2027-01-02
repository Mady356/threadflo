#!/usr/bin/env node
// Fast, credential-free regression checks for any branch in the release stacks.
//
// Every suite here runs in-process or against in-memory fixtures: no database,
// no browser, no build, no provider keys. A suite is skipped (not failed) when
// the branch does not contain it, so the same file works on main, the merchant
// candidate and the stacked Intelligence branches.
//
//   node scripts/ci/fast-checks.mjs            run everything present
//   node scripts/ci/fast-checks.mjs --list     show what would run on this branch
//   node scripts/ci/fast-checks.mjs inventory  run suites whose name contains "inventory"
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const tsx = file => ['node', '--import', 'tsx', file];
const nodeTest = file => ['node', '--import', 'tsx', '--test', file];
const npm = script => ['npm', 'run', '-s', script];

// area: what a failure means for the merchant pilot.
export const SUITES = [
  // The whole-app typecheck needs more than Node's default heap; without this it runs out of memory on a laptop.
  { name: 'typecheck', area: 'whole app', cmd: ['node', '--max-old-space-size=4096', 'node_modules/typescript/bin/tsc', '--noEmit', '--incremental', 'false'], requires: ['tsconfig.json'] },
  { name: 'inventory-integrity', area: 'stock ownership on transfer, sale, receive, return', cmd: npm('test:inventory'), script: 'test:inventory' },
  { name: 'production-contracts', area: 'production planning and transfers', cmd: npm('test:production:contracts'), script: 'test:production:contracts' },
  { name: 'sales-v2', area: 'Sales cart, finance, fulfilment, returns', cmd: npm('test:sales:v2'), script: 'test:sales:v2' },
  { name: 'sharing-v2', area: 'shared links and permissions', cmd: npm('test:sharing-v2'), script: 'test:sharing-v2' },
  { name: 'pwa-offline-notes', area: 'offline notes stay on the device, scoped to one business, never posted', cmd: tsx('scripts/pwa-offline-notes-tests.ts'), requires: ['scripts/pwa-offline-notes-tests.ts'] },
  { name: 'business-calendar', area: 'transaction dates on the business timezone on any device', cmd: tsx('scripts/business-calendar-device-tests.ts'), requires: ['scripts/business-calendar-device-tests.ts'] },
  { name: 'app-checks', area: 'in-app checks stay off until a branch is named; bill sums', cmd: nodeTest('scripts/app-checks-tests.ts'), requires: ['scripts/app-checks-tests.ts'] },
  { name: 'connection-agents', area: 'agents on a shop’s connections: the 27 agreed, off unless a business is named, money only for owners', cmd: nodeTest('scripts/connection-agents-tests.ts'), requires: ['scripts/connection-agents-tests.ts'] },
  { name: 'connection-agents-server', area: 'agents on a shop’s connections: nothing asked while off, one failing hides only itself, parcels joined by order number, no tokens read', cmd: nodeTest('scripts/connection-agents-server-tests.mts'), requires: ['scripts/connection-agents-server-tests.mts'] },
  { name: 'connection-agents-couriers', area: 'failed, stuck and returned parcels, cash owed, weights, risk, wallet and sending costs: the courier’s word only, edges of each number of days, money only for owners, no customer details', cmd: nodeTest('scripts/connection-agents-couriers-tests.mts'), requires: ['scripts/connection-agents-couriers-tests.mts'] },
  { name: 'connection-agents-shiprocket-reading', area: 'Shiprocket read for the agents: every status, nothing of a buyer kept, nothing read while off, the push refuses without its token, the password only with the tick', cmd: nodeTest('scripts/connection-agents-shiprocket-reading-tests.mts'), requires: ['scripts/connection-agents-shiprocket-reading-tests.mts'] },
  { name: 'connection-agents-shopify-orders', area: 'agents on a shop’s connections: whether an online order can go today, its sale recorded once, why stock differs; nothing written, nothing said while off', cmd: nodeTest('scripts/connection-agents-shopify-orders-tests.mts'), requires: ['scripts/connection-agents-shopify-orders-tests.mts'] },
  { name: 'connection-agents-shopify-listings', area: 'agents on a shop’s connections, 4, 6, 7 and 8: today’s Shopify reading unchanged while off, no customer kept, words for unsent custom orders only, returns only with the permission', cmd: nodeTest('scripts/connection-agents-shopify-listings-tests.mts'), requires: ['scripts/connection-agents-shopify-listings-tests.mts'] },
  { name: 'connection-agents-together', area: 'what the Shiprocket reader stores, told by the agents that read it: stuck parcels, payouts, the wallet, risky orders, orders sent in two parcels', cmd: nodeTest('scripts/connection-agents-together-tests.mts'), requires: ['scripts/connection-agents-together-tests.mts'] },
  { name: 'connection-agents-delhivery', area: 'Delhivery: only tracking can be asked for, no receiver kept, nothing read while off, the payout and weight files', cmd: nodeTest('scripts/connection-agents-delhivery-tests.mts'), requires: ['scripts/connection-agents-delhivery-tests.mts'] },
  { name: 'connection-agents-razorpay', area: 'Razorpay: only listed reads can be built, nothing read while off, nothing of the payer kept, and the four lines that use it', cmd: nodeTest('scripts/connection-agents-razorpay-tests.mts'), requires: ['scripts/connection-agents-razorpay-tests.mts'] },
  { name: 'connection-agents-zoho', area: 'agents on Zoho Books: reads only, a limit on calls, no name or account number kept, only an exact sum explains a bank line', cmd: nodeTest('scripts/connection-agents-zoho-tests.mts'), requires: ['scripts/connection-agents-zoho-tests.mts'] },
  { name: 'connection-agents-all', area: 'agents on a shop’s connections, all parts at once: one timer, which reader runs for whom, tax inside the fee, an order’s bill, Delhivery’s own reader with 10 to 12, all seven that feed “Orders that need you”', cmd: nodeTest('scripts/connection-agents-all-tests.mts'), requires: ['scripts/connection-agents-all-tests.mts'] },
  { name: 'connection-agents-screens', area: 'how the screens draw what the agents say: a warning looks like one, one main button and Done at the foot, the rest as rows, one row for each thing', cmd: nodeTest('scripts/connection-agents-screens-tests.tsx'), requires: ['scripts/connection-agents-screens-tests.tsx'] },
  { name: 'connection-agents-ads-and-card', area: 'adverts for sold-out pieces and the card inside Shopify: Meta only read, nothing asked while off, no claim on a piece of unknown size or another shop’s product; the card answers only a good signed token, with counts and dates', cmd: nodeTest('scripts/connection-agents-ads-and-card-tests.mts'), requires: ['scripts/connection-agents-ads-and-card-tests.mts'] },
  { name: 'app-checks-supplier-deliveries', area: 'supplier deliveries: settled receipts only, one branch, rates by role', cmd: nodeTest('scripts/app-checks-supplier-deliveries-tests.ts'), requires: ['scripts/app-checks-supplier-deliveries-tests.ts'] },
  { name: 'app-checks-tally-reason', area: 'why TallyPrime is unavailable, in shop words and India time', cmd: nodeTest('scripts/app-checks-tally-reason-tests.ts'), requires: ['scripts/app-checks-tally-reason-tests.ts'] },
  { name: 'app-checks-worker-pieces', area: 'rework counted from a job worker’s own jobs, never compared', cmd: nodeTest('scripts/app-checks-worker-pieces-tests.ts'), requires: ['scripts/app-checks-worker-pieces-tests.ts'] },
  { name: 'app-checks-item-returns', area: 'sold and returned pieces on one basis; no customer details', cmd: nodeTest('scripts/app-checks-item-returns-tests.ts'), requires: ['scripts/app-checks-item-returns-tests.ts'] },
  { name: 'app-checks-payment-reminder', area: 'overdue invoice reminder: same balance as the screen, silent otherwise', cmd: nodeTest('scripts/app-checks-payment-reminder-tests.ts'), requires: ['scripts/app-checks-payment-reminder-tests.ts'] },
  { name: 'app-checks-catalogue', area: 'wholesale catalogue: who may see it, what is left out, prices with GST', cmd: nodeTest('scripts/app-checks-catalogue-tests.ts'), requires: ['scripts/app-checks-catalogue-tests.ts'] },
  { name: 'purchase-to-check', area: 'Purchase staff send a purchase, the owner or a manager checks and saves it: one draft, one person at a time', cmd: npm('test:purchase-to-check'), script: 'test:purchase-to-check' },
  { name: 'purchase-item-search', area: 'an item or piece code finds its original invoices, within one store', cmd: tsx('scripts/purchase-item-search-tests.ts'), requires: ['scripts/purchase-item-search-tests.ts'] },
  { name: 'sales-online-orders', area: 'online orders in Sales: wording, stock, matches, store and business scope, no tokens', cmd: ['node', '--import', 'tsx', '--test', 'scripts/sales-online-orders-tests.ts', 'scripts/sales-online-orders-server-tests.mts'], requires: ['scripts/sales-online-orders-tests.ts', 'scripts/sales-online-orders-server-tests.mts'] },
  { name: 'shopify-stock', area: 'stock differences: what counts as one, orders waiting, every store, owner or admin only, never a false all-clear', cmd: ['node', '--import', 'tsx', '--test', 'scripts/shopify-stock-tests.ts', 'scripts/shopify-stock-server-tests.mts'], requires: ['scripts/shopify-stock-tests.ts', 'scripts/shopify-stock-server-tests.mts'] },
  { name: 'shopify-read-now', area: 'Shopify orders, products and stock: off by default, allowed scopes only, waits when limited', cmd: tsx('scripts/shopify-read-now-tests.mts'), requires: ['scripts/shopify-read-now-tests.mts'] },
  { name: 'shopify-timer', area: 'Shopify read by the timer: orders often, products daily, no shop that should be left alone, one failure never stops the rest', cmd: ['node', '--import', 'tsx', '--test', 'scripts/shopify-timer-tests.mts'], requires: ['scripts/shopify-timer-tests.mts'] },
  { name: 'shopify-day-check', area: 'one day of online orders beside Shopify: every difference named, India days, never an all-clear from half a day', cmd: ['node', '--import', 'tsx', '--test', 'scripts/shopify-day-check-tests.mts'], requires: ['scripts/shopify-day-check-tests.mts'] },
  { name: 'purchase-to-receive', area: 'recorded purchases with goods still to arrive', cmd: tsx('scripts/purchase-to-receive-tests.ts'), requires: ['scripts/purchase-to-receive-tests.ts'] },
  { name: 'production-write-offs', area: 'lost material and pieces, karigar rate approval, expected items', cmd: tsx('scripts/production-write-off-and-rate-tests.ts'), requires: ['scripts/production-write-off-and-rate-tests.ts'] },
  { name: 'provider-connections', area: 'read-only guards for Shopify and Razorpay sign-in', cmd: tsx('scripts/provider-connection-tests.ts'), requires: ['scripts/provider-connection-tests.ts'] },
  { name: 'google-shop', area: 'the shop on Google: only chosen items, no counts, costs or codes, and never half a file', cmd: npm('test:google-shop'), script: 'test:google-shop' },
  { name: 'picks', area: 'the picks link: off by default, nothing private on the public page, totals only, stopped links stay stopped', cmd: npm('test:picks'), script: 'test:picks' },
  { name: 'delhivery-connection', area: 'one tracking read, token storage rules', cmd: tsx('scripts/delhivery-connection-tests.ts'), requires: ['scripts/delhivery-connection-tests.ts'] },
  { name: 'shiprocket-connection', area: 'password not stored unless asked, eight requests only', cmd: tsx('scripts/shiprocket-connection-tests.ts'), requires: ['scripts/shiprocket-connection-tests.ts'] },
  { name: 'zoho-write-lock', area: 'Zoho Books stays read-only until unlocked', cmd: tsx('scripts/zoho-write-lock-tests.ts'), requires: ['scripts/zoho-write-lock-tests.ts'] },
  { name: 'merchant-recovery-messages', area: 'staff told whether a transaction happened; conflicts answer at once', cmd: tsx('scripts/merchant-recovery-message-tests.ts'), requires: ['scripts/merchant-recovery-message-tests.ts'] },
  { name: 'auth-onboarding', area: 'sign-in and staff invitations', cmd: tsx('scripts/auth-onboarding-tests.ts'), requires: ['scripts/auth-onboarding-tests.ts'] },
  { name: 'google-joining', area: 'joining a business with Google: who asks, who lets them in, and what the database refuses', cmd: npm('test:google-joining'), script: 'test:google-joining' },
  { name: 'buying-prices', area: 'what the shop paid reaches only the owner, managers and Purchase staff', cmd: npm('test:buying-prices'), script: 'test:buying-prices' },
  { name: 'digital-invoice', area: 'PDF invoice output', cmd: tsx('scripts/product-ops/digital-invoice-tests.ts'), requires: ['scripts/product-ops/digital-invoice-tests.ts'] },
  { name: 'atlas', area: 'Living Map hierarchy, design evidence and scoped discussion', cmd: npm('test:atlas'), script: 'test:atlas' },
  { name: 'atlas-audit', area: 'Living Map route and evidence drift', cmd: npm('audit:atlas'), script: 'audit:atlas' },
  { name: 'living-map', area: 'Living Map metrics and access', cmd: npm('test:living-map'), script: 'test:living-map' },
  { name: 'living-map-metric-reads', area: 'Living Map metric reads', cmd: npm('test:living-map-metric-reads'), script: 'test:living-map-metric-reads' },
  { name: 'intelligence-v4', area: 'Intelligence answers (deterministic eval)', cmd: npm('test:intelligence:v4'), script: 'test:intelligence:v4' },
  { name: 'intelligence-ask-switch', area: 'Ask stays off unless switched on: no model call, nothing saved; reports unaffected', cmd: ['node', '--import', 'tsx', '--experimental-test-module-mocks', '--test', 'scripts/intelligence-ask-switch.test.ts', 'scripts/intelligence-ask-switch-route.test.ts'], requires: ['scripts/intelligence-ask-switch.test.ts', 'scripts/intelligence-ask-switch-route.test.ts'] },
  { name: 'start-from-files', area: 'Import from the shop’s own Excel or CSV: off by default, values as written, no stock, the existing review is the only writer', cmd: ['node', '--import', 'tsx', '--experimental-test-module-mocks', '--test', 'scripts/start-from-files.test.ts', 'scripts/start-from-files-route.test.ts'], requires: ['scripts/start-from-files.test.ts', 'scripts/start-from-files-route.test.ts'] },
  // Intelligence stack (#85 onward). Skipped on branches that do not have them.
  { name: 'product-stock-forecast', area: 'Product & Stock agent', cmd: tsx('scripts/product-stock-forecast-tests.ts'), requires: ['scripts/product-stock-forecast-tests.ts'] },
  { name: 'product-stock-v2', area: 'Product & Stock agent', cmd: tsx('scripts/product-stock-v2-tests.ts'), requires: ['scripts/product-stock-v2-tests.ts'] },
  { name: 'product-stock-v3', area: 'Product & Stock agent posting safety', cmd: tsx('scripts/product-stock-v3-tests.ts'), requires: ['scripts/product-stock-v3-tests.ts'] },
  { name: 'agents-gst-compliance', area: 'GST & compliance agent (GSTR-1 review draft, checks, Tally comparison)', cmd: npm('test:agents:gst-compliance'), script: 'test:agents:gst-compliance' },
  { name: 'cash-import-format', area: 'Cash agent courier/bank import', cmd: nodeTest('scripts/cash-import-format.test.mjs'), requires: ['scripts/cash-import-format.test.mjs'] },
  { name: 'cash-reconciliation-v2', area: 'Cash agent settlement matching', cmd: nodeTest('scripts/cash-reconciliation-v2.test.mjs'), requires: ['scripts/cash-reconciliation-v2.test.mjs'] },
  // HQ Control Room agents (read/propose only; synthetic fixtures).
  { name: 'release-steward', area: 'HQ release ledger: deployed SHA, pending migrations, gate evidence', cmd: npm('test:agents:release-steward'), script: 'test:agents:release-steward' },
  { name: 'stack-librarian', area: 'HQ pull request stacks and since-last-visit diff', cmd: npm('test:agents:stack-librarian'), script: 'test:agents:stack-librarian' },
  // HQ agents (read/propose only).
  { name: 'agents-evaluation-steward', area: 'HQ evaluation score history and regression diff', cmd: npm('test:agents:evaluation-steward'), script: 'test:agents:evaluation-steward' },
  { name: 'agents-findings-triage', area: 'HQ engineering findings re-check and priority proposals', cmd: npm('test:agents:findings-triage'), script: 'test:agents:findings-triage' },
  { name: 'agents-gst-itc-matcher', area: 'GST & compliance agent: GSTR-2B against purchase register (review only)', cmd: npm('test:agents:gst-itc-matcher'), script: 'test:agents:gst-itc-matcher' },
  { name: 'eway-file', area: 'E-way bill file: the invoice to the paisa, what the portal refuses, and nothing private in it', cmd: npm('test:eway-file'), script: 'test:eway-file' },
  { name: 'item-gst', area: 'GST for many items at once and the turnover answer: grouping, dated records, permissions, shoes by the pair', cmd: npm('test:item-gst'), script: 'test:item-gst' },
  { name: 'agents-gst-compliance-calendar', area: 'GST & compliance agent: due dates from the reviewed rule table, e-way validity', cmd: npm('test:agents:gst-compliance-calendar'), script: 'test:agents:gst-compliance-calendar' },
  { name: 'agents-connection-health', area: 'Connection Health agent (integration verdicts)', cmd: npm('test:agents:connection-health'), script: 'test:agents:connection-health' },
  { name: 'agents-books-posting', area: 'Books Posting agent (accounting outbox safety)', cmd: npm('test:agents:books-posting'), script: 'test:agents:books-posting' },
  { name: 'agents-export-format', area: 'Export Format agent: CSV column mapping proposals (read-only)', cmd: npm('test:agents:export-format'), script: 'test:agents:export-format' },
  { name: 'agents-mapping-linking', area: 'Mapping & Linking agent: variant batches and link review (read-only)', cmd: npm('test:agents:mapping-linking'), script: 'test:agents:mapping-linking' },
  { name: 'customer-assistance-message', area: 'Customer Assistance helper for one pasted message (staff-first, unsent drafts)', cmd: npm('test:intelligence:customer-message'), script: 'test:intelligence:customer-message' },
  { name: 'customer-assistance-advisors', area: 'Customer Assistance size advisor, care answers and colour families (staff-first, unsent drafts)', cmd: npm('test:intelligence:customer-message-advisors'), script: 'test:intelligence:customer-message-advisors' },
  { name: 'agents-handoff-worker', area: 'HQ handoff queue: leases, fencing, replay', cmd: npm('test:agents:handoff-worker'), script: 'test:agents:handoff-worker' },
  { name: 'agents-brain-keeper', area: 'HQ decision citations and Brain update drafts', cmd: npm('test:agents:brain-keeper'), script: 'test:agents:brain-keeper' },
  { name: 'agent-listing-studio', area: 'Listing Studio agent (draft Shopify listings, propose only)', cmd: npm('test:agents:listing-studio'), script: 'test:agents:listing-studio' },
  { name: 'agent-listing-studio-background', area: 'Listing Studio background step (cut-out checks, product pixels preserved)', cmd: npm('test:agents:listing-studio-background'), script: 'test:agents:listing-studio-background' },
  { name: 'agent-listing-studio-capture', area: 'Listing Studio capture tools (colour truth, detail crops, bulk grouping; propose only)', cmd: npm('test:agents:listing-studio-capture'), script: 'test:agents:listing-studio-capture' },
  { name: 'agent-listing-studio-search', area: 'Listing Studio buyer search words (reviewed facts only)', cmd: npm('test:agents:listing-studio-search'), script: 'test:agents:listing-studio-search' },
  { name: 'wholesale-catalogue', area: 'Wholesale catalogue agent (tier-safe plans, PDF)', cmd: npm('test:agents:wholesale-catalogue'), script: 'test:agents:wholesale-catalogue' },
  { name: 'buyer-followup', area: 'Wholesale buyer follow-up agent', cmd: npm('test:agents:buyer-followup'), script: 'test:agents:buyer-followup' },
  { name: 'reorder-rhythm', area: 'Buyer follow-up reorder rhythm (cadence, not forecast)', cmd: npm('test:agents:reorder-rhythm'), script: 'test:agents:reorder-rhythm' },
  { name: 'exhibition', area: 'Wholesale catalogue exhibition mode (plan, order sheet, reconciliation)', cmd: npm('test:agents:exhibition'), script: 'test:agents:exhibition' },
  { name: 'festive-planner', area: 'Festive & season planner (build-for-review)', cmd: npm('test:agents:festive-planner'), script: 'test:agents:festive-planner' },
  { name: 'karigar-planner', area: 'Karigar & production planner (build-for-review)', cmd: npm('test:agents:karigar-planner'), script: 'test:agents:karigar-planner' },
  { name: 'fabric-yield', area: 'Fabric yield (build-for-review)', cmd: npm('test:agents:fabric-yield'), script: 'test:agents:fabric-yield' },
  { name: 'dye-lots', area: 'Dye-lot planning and shade tracking (build-for-review)', cmd: npm('test:agents:dye-lots'), script: 'test:agents:dye-lots' },
  { name: 'karigar-quality', area: 'Karigar quality record (build-for-review)', cmd: npm('test:agents:karigar-quality'), script: 'test:agents:karigar-quality' },
  { name: 'materials-plan', area: 'Materials plan (build-for-review)', cmd: npm('test:agents:materials-plan'), script: 'test:agents:materials-plan' },
  { name: 'ad-calendar', area: 'Stock-aware ad calendar (build-for-review)', cmd: npm('test:agents:ad-calendar'), script: 'test:agents:ad-calendar' },
  { name: 'karigar-khata', area: 'Karigar khata: running account per karigar (build-for-review)', cmd: npm('test:agents:karigar-khata'), script: 'test:agents:karigar-khata' },
  { name: 'returns-insight', area: 'Returns & quality insight agent (build-for-review)', cmd: npm('test:agents:returns-insight'), script: 'test:agents:returns-insight' },
  { name: 'costing-pricing', area: 'Costing & pricing agent (build-for-review)', cmd: npm('test:agents:costing-pricing'), script: 'test:agents:costing-pricing' },
  { name: 'dead-stock-rescue', area: 'Dead-stock rescue options (costing-pricing, build-for-review)', cmd: npm('test:agents:dead-stock-rescue'), script: 'test:agents:dead-stock-rescue' },
  { name: 'quote-builder', area: 'Custom and bulk order quotes (costing-pricing, build-for-review)', cmd: npm('test:agents:quote-builder'), script: 'test:agents:quote-builder' },
  { name: 'agents-merchant-onboarding', area: 'Merchant onboarding agent: import proposal from existing-business files (read-only)', cmd: npm('test:agents:merchant-onboarding'), script: 'test:agents:merchant-onboarding' },
  { name: 'rto-risk', area: 'Order Operations RTO risk before dispatch', cmd: npm('test:agents:rto-risk'), script: 'test:agents:rto-risk' },
  { name: 'alterations', area: 'Order Operations alteration and stitching tracker', cmd: npm('test:agents:alterations'), script: 'test:agents:alterations' },
  { name: 'cod-calendar', area: 'Cash agent COD cash calendar', cmd: npm('test:agents:cod-calendar'), script: 'test:agents:cod-calendar' },
  { name: 'payment-claims', area: 'Cash agent payment-claim matching', cmd: npm('test:agents:payment-claims'), script: 'test:agents:payment-claims' },
  { name: 'courier-bill-audit', area: 'Cash agent courier bill audit', cmd: npm('test:agents:courier-bill-audit'), script: 'test:agents:courier-bill-audit' },
  { name: 'courier-chooser', area: 'Order Operations courier chooser', cmd: npm('test:agents:courier-chooser'), script: 'test:agents:courier-chooser' },
  { name: 'agent-network', area: 'Agent handoffs, abstention explainer and morning summary (build-for-review)', cmd: npm('test:agents:agent-network'), script: 'test:agents:agent-network' },
  { name: 'agents-supplier-bill-checker', area: 'Supplier bill checker: arithmetic, GST type, GSTIN, HSN, duplicates', cmd: npm('test:agents:supplier-bill-checker'), script: 'test:agents:supplier-bill-checker' },
  { name: 'agents-supplier-price-list', area: 'Supplier price-list comparison and price changes', cmd: npm('test:agents:supplier-price-list'), script: 'test:agents:supplier-price-list' },
  { name: 'agents-supplier-po-chaser', area: 'Purchase-order chaser: open, overdue, short and over-supplied lines', cmd: npm('test:agents:supplier-po-chaser'), script: 'test:agents:supplier-po-chaser' },
  { name: 'agents-supplier-scorecard', area: 'Supplier scorecard: sample-gated delivery, QC, returns and price counts', cmd: npm('test:agents:supplier-scorecard'), script: 'test:agents:supplier-scorecard' },
  { name: 'agents-supplier-payment-planner', area: 'Supplier payment proposal from explicit bills and a cash range', cmd: npm('test:agents:supplier-payment-planner'), script: 'test:agents:supplier-payment-planner' },
  { name: 'vyapar-import', area: 'Vyapar backup: opened on the device, prices with GST, nothing added twice, history and stock left behind', cmd: npm('test:vyapar-import'), script: 'test:vyapar-import' },
  { name: 'instagram', area: 'Instagram for a shop: signed messages, the 24 hours, one account per business, a post that never goes up twice, and words nobody made up', cmd: npm('test:instagram'), script: 'test:instagram' },
  { name: 'whatsapp-part', area: 'WhatsApp part: what each person sees, privacy between owner and workers, and the screens', cmd: npm('test:whatsapp-part'), script: 'test:whatsapp-part' },
  { name: 'legal', area: 'Privacy, terms and data deletion pages: no detail left blank, and someone to write to', cmd: npm('test:legal'), script: 'test:legal' },
  { name: 'online-agent', area: 'The agent on a shop\'s Shopify store: what it may say, who may reach it, its limits, and the fee', cmd: npm('test:online-agent'), script: 'test:online-agent' },
  { name: 'bill-inbox', area: 'Bills forwarded on WhatsApp: linking, limits, retries and the draft purchase', cmd: npm('test:bill-inbox'), script: 'test:bill-inbox' },
  { name: 'photo-reading', area: 'Product photo details from the hosted reader: questions, checks and dispatch', cmd: npm('test:photo-reading'), script: 'test:photo-reading' },
  { name: 'purchase-photo-details', area: 'Work and other colours chosen on a new item: kept with it, found by item search, never on stock', cmd: tsx('scripts/purchase-photo-details-tests.ts'), requires: ['scripts/purchase-photo-details-tests.ts'] },
  { name: 'piece-codes', area: 'Short piece codes: assignment, lookup, printing and barcode guns', cmd: npm('test:piece-codes'), script: 'test:piece-codes' },
  { name: 'scanner-camera-controls', area: 'Label camera torch and zoom appear only when the phone offers them', cmd: nodeTest('scripts/scanner-camera-controls.test.ts'), requires: ['scripts/scanner-camera-controls.test.ts'] },
  { name: 'bill-reading', area: 'Bill reading: model choice, provider contract and the scoring sheet', cmd: npm('test:bills'), script: 'test:bills' },
  { name: 'bill-read-recovery', area: 'A bill read that dies midway: seen as stopped at the next look, read again by one reader only, plain words for staff', cmd: nodeTest('scripts/invoice-read-recovery.test.ts'), requires: ['scripts/invoice-read-recovery.test.ts'] },
  { name: 'bill-read-dispatch', area: 'Reopening a purchase picks up only its own stopped bill read; a plain look never starts one', cmd: tsx('scripts/invoice-dispatch-tests.ts'), requires: ['scripts/invoice-dispatch-tests.ts'] },
  { name: 'agents-whatsapp-export-digest', area: 'Stand-alone WhatsApp exported-chat digest (off; INT-RESEARCH-07)', cmd: npm('test:agents:whatsapp-export-digest'), script: 'test:agents:whatsapp-export-digest' },
  { name: 'agents-books-export', area: 'Stand-alone books export explainer: ageing, changes, unusual entries', cmd: npm('test:agents:books-export'), script: 'test:agents:books-export' },
  { name: 'agents-approval-tracker', area: 'pieces out on approval and consignment, overdue and follow-up', cmd: npm('test:agents:approval-tracker'), script: 'test:agents:approval-tracker' },
  { name: 'agents-day-close', area: 'day-close cash, UPI and card check', cmd: npm('test:agents:day-close'), script: 'test:agents:day-close' },
  { name: 'agents-stock-count', area: 'stock-count plan and variance explanation', cmd: npm('test:agents:stock-count'), script: 'test:agents:stock-count' },
  { name: 'agents-listing-health', area: 'Online listing health: ranked fix list from a Shopify products export', cmd: npm('test:agents:listing-health'), script: 'test:agents:listing-health' },
  { name: 'agents-review-digest', area: 'Customer review themes, trend and routed handoffs', cmd: npm('test:agents:review-digest'), script: 'test:agents:review-digest' },
  { name: 'agents-marketplace-payout-audit', area: 'Marketplace settlement report audit against its own columns and the shop order list', cmd: npm('test:agents:marketplace-payout-audit'), script: 'test:agents:marketplace-payout-audit' },
  { name: 'agents-money-position', area: 'Where is my money: position statement from any one bucket, never a profit figure', cmd: npm('test:agents:money-position'), script: 'test:agents:money-position' },
  { name: 'agents-occasion-list', area: 'Occasion call list for staff: consent, do-not-contact, cadence not forecast', cmd: npm('test:agents:occasion-list'), script: 'test:agents:occasion-list' },
  { name: 'agents-pilot-pulse', area: 'Pilot Pulse: live-use adoption, funnels, friction and data health from aggregate snapshots', cmd: npm('test:agents:pilot-pulse'), script: 'test:agents:pilot-pulse' },
  // CI selection policy itself.
  { name: 'ci-selection-policy', area: 'workflow selection', cmd: ['node', '--test', 'scripts/ci/fast-checks.test.mjs', 'scripts/ci/bridge-installer-inputs.test.mjs'], requires: ['scripts/ci/fast-checks.test.mjs', 'scripts/ci/bridge-installer-inputs.test.mjs'] },
];

export function selectSuites(suites, { scripts, exists, filters = [] }) {
  return suites.map(suite => {
    const missing = suite.script && !(suite.script in scripts)
      ? `npm script ${suite.script}`
      : (suite.requires ?? []).find(file => !exists(file));
    const filtered = filters.length > 0 && !filters.some(f => suite.name.includes(f));
    return { ...suite, skip: filtered ? 'not selected' : missing ? `branch has no ${missing}` : null };
  });
}

function run(suite) {
  return new Promise(resolve => {
    const started = performance.now();
    const child = spawn(suite.cmd[0], suite.cmd.slice(1), { env: { ...process.env, FORCE_COLOR: '0' } });
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('close', (code, signal) => resolve({ ...suite, code: code ?? signal, seconds: (performance.now() - started) / 1000, output }));
  });
}

async function main() {
  const args = process.argv.slice(2);
  const list = args.includes('--list');
  const filters = args.filter(a => !a.startsWith('--'));
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {};
  const plan = selectSuites(SUITES, { scripts, exists: existsSync, filters });
  const runnable = plan.filter(s => !s.skip);
  if (list) {
    for (const s of plan) console.log(`${s.skip ? 'skip' : 'run '}  ${s.name.padEnd(26)} ${s.skip ?? s.cmd.join(' ')}`);
    return;
  }
  // Database-backed and live suites are out of scope by construction.
  process.env.RESEARCH_LIVE_MODE = 'disabled';
  process.env.INTELLIGENCE_TEST_PROVIDER ??= 'deterministic';
  process.env.SATVASEEKR_APP_ENV ??= 'development';
  process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV ??= 'development';
  process.env.NEXT_TELEMETRY_DISABLED = '1';

  const started = performance.now();
  const queue = [...runnable];
  const results = [];
  const workers = Array.from({ length: Math.max(1, Math.min(availableParallelism(), 4)) }, async () => {
    while (queue.length) {
      const result = await run(queue.shift());
      console.log(`${result.code === 0 ? 'PASS' : 'FAIL'}  ${result.name.padEnd(26)} ${result.seconds.toFixed(1)}s`);
      results.push(result);
    }
  });
  await Promise.all(workers);
  const failed = results.filter(r => r.code !== 0);
  for (const r of failed) {
    console.log(`\n::group::${r.name} output (last 60 lines)`);
    console.log(r.output.trimEnd().split('\n').slice(-60).join('\n'));
    console.log('::endgroup::');
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=${r.name} failed::${r.area}. Re-run locally: node scripts/ci/fast-checks.mjs ${r.name}`);
  }
  const wall = (performance.now() - started) / 1000;
  const order = new Map(SUITES.map((s, i) => [s.name, i]));
  const rows = [...results, ...plan.filter(s => s.skip)].sort((a, b) => order.get(a.name) - order.get(b.name));
  const summary = [
    `### Fast PR checks: ${failed.length ? `${failed.length} failed` : 'all passed'} in ${wall.toFixed(0)}s`,
    '',
    '| Suite | Covers | Result | Time |',
    '|---|---|---|---|',
    ...rows.map(r => `| ${r.name} | ${r.area} | ${r.skip ? `skipped (${r.skip})` : r.code === 0 ? 'pass' : '**FAIL**'} | ${r.skip ? '' : `${r.seconds.toFixed(1)}s`} |`),
    '',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(`\n${runnable.length - failed.length}/${runnable.length} suites passed, ${plan.length - runnable.length} skipped, ${wall.toFixed(1)}s wall`);
  if (failed.length) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
