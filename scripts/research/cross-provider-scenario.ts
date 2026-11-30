/** Cross-provider research through the real Explorer API. Never seeds or imports records/connections. */
import assert from "node:assert/strict";

type Obj = Record<string, any>;
export interface CrossProviderScenarioInput {
  baseUrl: string;
  tenantId: string;
  overview: Obj | (() => Promise<Obj>);
  api: (query: Record<string, string>) => Promise<any>;
  post: (body: Obj) => Promise<any>;
}

export async function runCrossProviderScenario(input: CrossProviderScenarioInput) {
  const { baseUrl, tenantId, api, post } = input;
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseUrl).hostname), "Synthetic cross-provider scenario is local only");
  const overview = typeof input.overview === "function" ? await input.overview() : input.overview;
  assert.equal(overview.tenant.id, tenantId);
  const connection = (provider: string) => {
    const matches = overview.connections.filter((c: Obj) => c.provider === provider || (provider === "zoho" && c.provider.startsWith("zoho.books.")));
    assert.equal(matches.length, 1, `Choose exactly one authorized ${provider} account in the scenario`);
    assert.equal(matches[0].status, "active", `${provider} connection must be active`);
    return matches[0];
  };
  const selected = {
    shop: connection("shopify.research"), razor: connection("razorpay.research"), tally: connection("tally.bridge"), zoho: connection("zoho"),
    ship: connection("synthetic.shiprocket"), carrier: connection("synthetic.delhivery"),
  };
  const dataset = (provider: keyof typeof selected, key: string) => {
    const found = overview.datasets.find((d: Obj) => d.connection_id === selected[provider].id && d.dataset_key === key);
    assert.ok(found, `Collect ${selected[provider].provider}.${key} through Explorer before running the scenario`);
    assert.ok(found.last_complete_run_id, `${key} requires complete fixture evidence`);
    return { ...found, provider: selected[provider].provider, account: selected[provider].external_account_id };
  };
  const datasets = {
    shopOrders: dataset("shop", "orders"), shopVariants: dataset("shop", "variants"), razorPayments: dataset("razor", "payments"), razorOrders: dataset("razor", "orders"),
    tallyItems: dataset("tally", "items"), tallyVouchers: dataset("tally", "vouchers"), zohoItems: dataset("zoho", "items"), zohoInvoices: dataset("zoho", "invoices"),
    shipShipments: dataset("ship", "shipments"), carrierTracking: dataset("carrier", "known_awb_tracking"),
  };
  const comparisons: Obj[] = [];
  const compare = async (id: string, title: string, left: Obj, leftKey: string, right: Obj, rightKey: string, note: string, normalize: string[] = []) => {
    const config = { left: { datasetId: left.id, keyPath: leftKey }, right: { datasetId: right.id, keyPath: rightKey }, normalize, basis: "last_complete_run" };
    const result = await post({ op: "compare", config });
    assert.ok(result.id);
    const first = await api({ op: "comparison", comparison: result.id });
    const rows = [...first.rows];
    for (let page = 2; rows.length % 50 === 0 && rows.length > 0; page++) {
      assert.ok(page <= 20, "Synthetic comparison evidence exceeds the bounded scenario size");
      const next = await api({ op: "comparison", comparison: result.id, page: String(page) });
      rows.push(...next.rows);
      if (next.rows.length < 50) break;
    }
    const evidence = { id, title, comparisonId: result.id, config, counts: first.comparison.summary.counts, duplicates: first.comparison.summary.duplicates,
      leftMarker: first.comparison.left_marker, rightMarker: first.comparison.right_marker,
      rows: rows.map((row: Obj) => ({ category: row.category, matchKey: row.match_key, leftRecordIds: row.left_record_ids, rightRecordIds: row.right_record_ids, leftVersionIds: row.left_version_ids, rightVersionIds: row.right_version_ids, discrepancies: row.discrepancies })), note };
    assert.equal(evidence.leftMarker.last_complete_run_id, left.last_complete_run_id);
    assert.equal(evidence.rightMarker.last_complete_run_id, right.last_complete_run_id);
    for (const row of evidence.rows) {
      assert.equal(row.leftRecordIds.length, row.leftVersionIds.length);
      assert.equal(row.rightRecordIds.length, row.rightVersionIds.length);
    }
    comparisons.push(evidence);
    return evidence;
  };
  const shipmentHints = await compare("CP01", "One Shopify order has multiple aggregator shipments", datasets.shopOrders, "id", datasets.shipShipments, "channel_order_id",
    "A merchant order reference can identify several shipments. It does not collapse split, return or replacement shipments into a sale.");
  assert.ok(shipmentHints.counts.one_to_many > 0, "Unified order-to-shipment scenario must show one-to-many evidence");
  const duplicateHints = await compare("CP02", "Duplicate payment-order hints remain ambiguous", datasets.shopOrders, "id", datasets.razorOrders, "notes.shopify_order_id",
    "Two native Razorpay order IDs carry the same Shopify GID hint; one is unpaid. This reference alone cannot establish a second sale or payment.");
  assert.ok(duplicateHints.counts.one_to_many > 0);
  const payments = await compare("CP03", "Native transaction payment IDs locate payment evidence", datasets.shopOrders, "transactions[].paymentId", datasets.razorPayments, "id",
    "A native payment identifier supplies stronger candidate evidence than equal amount. Authorization/capture rows and refunds still require their own interpretation.");
  assert.ok(payments.counts.one_to_one > 0);
  const missing = await compare("CP04", "Captured standalone payments have no provider order reference", datasets.razorPayments, "order_id", datasets.razorOrders, "id",
    "A captured payment without order_id stays missing-key evidence. Equal amounts do not authorize assigning it to the Shopify order.");
  assert.ok(missing.counts.left_missing_key > 0);
  const skuDuplicates = await compare("CP05", "Duplicate accounting SKUs do not identify one stock item", datasets.zohoItems, "sku", datasets.zohoItems, "sku",
    "Self-comparison exposes duplicate SKU cohorts and missing SKU values without changing any stock item.");
  assert.ok(skuDuplicates.counts.many_to_many > 0 && skuDuplicates.duplicates.left > 0);
  const article = await compare("CP06", "Native accounting article references cross systems", datasets.tallyItems, "PARTNO", datasets.zohoItems, "custom_fields[].value",
    "Shared article references are candidates; different names/SKUs and missing references remain visible. Tally GUIDs and Zoho item IDs stay separate.", ["trim", "lowercase"]);
  const articleMatches = article.counts.one_to_one + article.counts.one_to_many + article.counts.many_to_one + article.counts.many_to_many;
  if (articleMatches === 0) article.note += " Measured full-scan list summaries omit Zoho custom_fields, so no article relationship can be established from this evidence tier. Detail collection is a separate required investigation.";
  await compare("CP07", "Accounting voucher references versus payment-order receipts", datasets.tallyVouchers, "REFERENCE", datasets.razorOrders, "receipt",
    "Voucher text and payment-order receipt text are literal references, not an adopted settlement or bank receipt.", ["trim", "lowercase"]);
  await compare("CP08", "Accounting invoice references versus payment-order receipts", datasets.zohoInvoices, "reference_number", datasets.razorOrders, "receipt",
    "Exact reference agreement or absence is measured; missing or differently formatted references are not fabricated.", ["trim", "lowercase"]);
  const awb = await compare("CP09", "Aggregator and carrier overlap through native AWB evidence", datasets.shipShipments, "awb", datasets.carrierTracking, "Shipment.AWB",
    "The same waybill is overlapping evidence of a shipment, not two expenses. Aggregator/carrier statuses, timestamps and order references retain their original meanings.");
  assert.ok(awb.counts.one_to_one > 0);
  await compare("CP10", "Online and accounting SKU coverage remains partial", datasets.shopVariants, "sku", datasets.zohoItems, "sku",
    "A shared synthetic SKU does not imply complete product coverage. Unmatched, duplicate and missing SKUs remain evidence for review.", ["trim", "lowercase"]);

  const readRecords = async (ds: Obj) => {
    const rows: Obj[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await api({ op: "records", dataset: ds.id, page: String(page), pageSize: "200" });
      rows.push(...result.records);
      if (rows.length >= result.total || !result.records.length) return rows;
    }
    throw new Error("Synthetic record evidence exceeds bounded scenario size");
  };
  const native: Record<string, Obj[]> = {};
  for (const [name, ds] of Object.entries(datasets)) native[name] = await readRecords(ds);
  const pin = async (ds: Obj, row: Obj | undefined, values: Obj): Promise<Obj> => {
    if (!row) return { observed: false, datasetId: ds.id, values: {} };
    const detail = await api({ op: "record", record: row.id });
    return { observed: true, provider: ds.provider, account: ds.account, datasetId: ds.id, lastCompleteRunId: ds.last_complete_run_id, recordId: row.id, externalId: row.external_id,
      versionId: detail.record.current_version_id, values };
  };
  const shopRow = native.shopOrders.find(row => row.payload.id === "gid://shopify/Order/7001");
  const razorRow = native.razorPayments.find(row => row.payload.id === "pay_SYNab12cd34ef56");
  const standalone = native.razorPayments.find(row => row.payload.id === "pay_SYNstandalone01");
  const tallyRow = native.tallyVouchers.find(row => row.payload.REFERENCE === "SHOPIFY #1001");
  const zohoRow = native.zohoInvoices.find(row => String(row.payload.reference_number ?? "").includes("SHOPIFY"));
  const shipmentRows = native.shipShipments.filter(row => row.payload.channel_order_id === "gid://shopify/Order/7001");
  // Explicit synthetic native keys select examples; every split-shipment candidate remains retained below.
  const shipRow = shipmentRows.find(row => row.external_id === "9007199254740993");
  const carrierRow = native.carrierTracking.find(row => row.external_id === "1234567890123");
  assert.ok(shopRow && razorRow && standalone && tallyRow && zohoRow && shipRow && carrierRow, "All selected native scenario references must be observed through Explorer");
  const examples = {
    shopify: await pin(datasets.shopOrders, shopRow, { id: shopRow.payload.id, name: shopRow.payload.name, createdAt: shopRow.payload.createdAt, financialStatus: shopRow.payload.displayFinancialStatus, amount: shopRow.payload.totalPriceSet, transactions: shopRow.payload.transactions, tracking: shopRow.payload.fulfillments }),
    razorpay: await pin(datasets.razorPayments, razorRow, { id: razorRow.payload.id, orderId: razorRow.payload.order_id, amountMinor: razorRow.payload.amount, currency: razorRow.payload.currency, status: razorRow.payload.status }),
    sameAmountStandalone: await pin(datasets.razorPayments, standalone, { id: standalone.payload.id, orderId: standalone.payload.order_id, amountMinor: standalone.payload.amount, status: standalone.payload.status }),
    tally: await pin(datasets.tallyVouchers, tallyRow, { guid: tallyRow.payload.GUID, date: tallyRow.payload.DATE, reference: tallyRow.payload.REFERENCE, narration: tallyRow.payload.NARRATION }),
    zoho: await pin(datasets.zohoInvoices, zohoRow, { invoiceId: zohoRow.payload.invoice_id, date: zohoRow.payload.date, reference: zohoRow.payload.reference_number, total: zohoRow.payload.total }),
    shiprocket: await pin(datasets.shipShipments, shipRow, { orderId: shipRow.payload.order_id, channelOrderId: shipRow.payload.channel_order_id, awb: shipRow.payload.awb, paymentMethod: shipRow.payload.payment_method, status: shipRow.payload.status, deliveredDate: shipRow.payload.delivered_date }),
    delhivery: await pin(datasets.carrierTracking, carrierRow, { awb: carrierRow.payload.Shipment?.AWB, reference: carrierRow.payload.Shipment?.ReferenceNo, orderType: carrierRow.payload.Shipment?.OrderType, codAmount: carrierRow.payload.Shipment?.CODAmount, status: carrierRow.payload.Shipment?.Status, deliveredDate: carrierRow.payload.Shipment?.DeliveryDate }),
  };
  const shipmentCandidates = await Promise.all(shipmentRows.map(row => pin(datasets.shipShipments, row, { orderId: row.payload.order_id, channelOrderId: row.payload.channel_order_id, awb: row.payload.awb, paymentMethod: row.payload.payment_method, status: row.payload.status })));
  const nativePaymentLabels = [...new Set(shipmentCandidates.map(candidate => String(candidate.values.paymentMethod)))];
  assert.ok(nativePaymentLabels.some(label => label.toUpperCase() === "COD") && nativePaymentLabels.some(label => label.toUpperCase() === "PREPAID"), "Split shipments retain their conflicting native payment labels");
  assert.equal(examples.razorpay.values.amountMinor, examples.sameAmountStandalone.values.amountMinor, "Same-amount ambiguity is deliberately observed");
  assert.equal(examples.sameAmountStandalone.values.orderId, null);
  assert.equal(examples.shopify.values.financialStatus, "PAID");
  assert.equal(examples.shiprocket.values.paymentMethod, "COD");
  assert.equal(examples.delhivery.values.orderType, "COD");
  const after = await api({ op: "overview", tenant: tenantId });
  for (const ds of Object.values(datasets)) {
    const current = after.datasets.find((row: Obj) => row.id === ds.id);
    assert.equal(current.records, ds.records, "Comparison does not create or merge source records");
    assert.equal(current.last_complete_run_id, ds.last_complete_run_id, "Comparison does not alter collection authority");
  }
  const metaConnections = overview.connections.filter((c: Obj) => c.provider.includes("meta"));
  const metaDatasets: Obj[] = [];
  for (const ds of overview.datasets.filter((d: Obj) => metaConnections.some((c: Obj) => c.id === d.connection_id) && d.last_complete_run_id)) {
    const conn = metaConnections.find((c: Obj) => c.id === ds.connection_id);
    const record = (await api({ op: "records", dataset: ds.id, page: "1", pageSize: "1" })).records[0];
    metaDatasets.push({ id: ds.id, dataset: ds.dataset_key, provider: conn.provider, records: ds.records, lastCompleteRunId: ds.last_complete_run_id,
      sample: record ? await pin({ ...ds, provider: conn.provider, account: conn.external_account_id }, record, {}) : null });
  }
  const evidence = { synthetic: true, status: "PASS", collectedAt: new Date().toISOString(), apiBase: `${baseUrl}/api/internal/research`, tenant: { id: tenantId, label: overview.tenant.label },
    providerConnectionsPreseededByHelper: false, sourceRecordsSeededByHelper: false, operationalWritesPerformed: false,
    datasets: Object.fromEntries(Object.entries(datasets).map(([name, ds]) => [name, { id: ds.id, provider: ds.provider, account: ds.account, dataset: ds.dataset_key, lastCompleteRunId: ds.last_complete_run_id, records: ds.records }])),
    comparisons, nativeExamples: examples, shipmentCandidates, nativePaymentLabels, representativeSelection: "Native fixture external IDs select examples only; all split-shipment candidates remain retained without source-authority adoption.",
    meta: { connected: metaConnections.length > 0, datasets: metaDatasets, note: "Campaign/ad aggregate evidence supplies channel context. It does not prove an order, customer, payment or receipt; no automatic attribution was attempted." },
    conclusions: ["One-to-many shipment and duplicate payment-order hints remain explicit candidate evidence.", "A same-amount standalone payment remains unassigned when the native order reference is absent.", "Duplicate and missing accounting SKUs remain unresolved; article references do not replace native identities.", "Shopify paid status and aggregator/carrier COD labels are retained as source disagreement, without imposing one source's authority.", "Aggregator/carrier overlap does not create another expense, remittance or bank receipt.", "No record merge, operational stock/finance write, opening inventory adoption or source-authority decision was performed."] };
  return { ...evidence, markdown: renderCrossProviderScenarioMarkdown(evidence) };
}

export function renderCrossProviderScenarioMarkdown(result: Obj): string {
  const lines = ["# Cross-provider synthetic research results", "", `Measured ${result.collectedAt}. Status: **${result.status}**. All source data is synthetic.`, "", `Research tenant: \`${result.tenant.id}\` (${result.tenant.label}). The helper used the authenticated Explorer API over worker-collected datasets and created comparison evidence only.`, "", "| Check | Measured result | Interpretation |", "|---|---|---|"];
  for (const cmp of result.comparisons) {
    const counts = Object.entries(cmp.counts).filter(([, n]) => Number(n) > 0).map(([key, value]) => `${key}: ${value}`).join("; ");
    lines.push(`| ${cmp.id} — ${cmp.title} | ${counts || "No matching observations"} | ${cmp.note} |`);
  }
  lines.push("", "Exact evidence pins:", "");
  for (const cmp of result.comparisons) lines.push(`- **${cmp.id}** comparison \`${cmp.comparisonId}\`: datasets \`${cmp.config.left.datasetId}\` / \`${cmp.config.right.datasetId}\`; complete runs \`${cmp.leftMarker.last_complete_run_id}\` / \`${cmp.rightMarker.last_complete_run_id}\`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.`);
  lines.push("", "Native reference examples:", "");
  for (const [name, example] of Object.entries(result.nativeExamples) as Array<[string, Obj]>) lines.push(`- **${name}**: record \`${example.recordId}\`, version \`${example.versionId}\`, native reference values \`${JSON.stringify(example.values)}\`.`);
  lines.push("", "Split-shipment candidate evidence (all matching native references retained):", "");
  for (const candidate of result.shipmentCandidates ?? []) lines.push(`- Native shipment \`${candidate.externalId}\`: record \`${candidate.recordId}\`, version \`${candidate.versionId}\`, native values \`${JSON.stringify(candidate.values)}\`.`);
  lines.push("", result.representativeSelection);
  for (const ds of result.meta.datasets ?? []) lines.push(`- **Meta ${ds.dataset}**: dataset \`${ds.id}\`, complete run \`${ds.lastCompleteRunId}\`, ${ds.records} records${ds.sample ? `; sample record \`${ds.sample.recordId}\`, version \`${ds.sample.versionId}\`` : ""}.`);
  lines.push("", ...result.conclusions.map((line: string) => `- ${line}`), "", result.meta.note, "", "These are fixture observations, with no merchant-live or provider-sandbox verification. Native export compatibility, complete retained history, real entitlement boundaries and live access remain separately gated.", "");
  return lines.join("\n");
}
