/** Isolated fictional HTTP fixtures. This tests rendered application flows, not a hosted merchant database. */
const { chromium, expect: baseExpect } = require("@playwright/test");
// Local Next compiles a source route on first navigation.
const expect = baseExpect.configure({ timeout: 30000 });
const assert = require("node:assert/strict");
const {createHash}=require("node:crypto");
const { mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const base = process.env.MORE_TEST_BASE || "http://localhost:3195",
  out = process.env.MORE_TEST_OUT || "/private/tmp/threadflo-more-qa";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
require("node:fs").rmSync(`${out}/results.json`,{force:true});
writeFileSync(`${out}/captures.json`,"[]");
const id = (n) => `77000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  entity = id(3),
  location = id(7),
  second = id(8),
  owner = id(5);
const now = "2026-11-23T10:00:00Z";
let detailedAttributes = false;
const savedProfile = require("../lib/smart-capture/contracts/examples/kurta-set.component-profile.json");
const savedAnalysis = require("../public/visual-decomposition/kurta_front.json");
const { extractionPreview } = require("tsx/cjs/api").require("../lib/passport/extraction-preview.ts", __filename);
const locations = [
  {
    id: location,
    company_entity_id: entity,
    name: "Main Godown",
    location_type: "godown",
    detail_revision: 1,
    location_note: "",
  },
  {
    id: second,
    company_entity_id: entity,
    name: "North Godown",
    location_type: "godown",
    detail_revision: 1,
    location_note: "",
  },
];
const products = [
  {
    id: id(10),
    title: "Cotton kurta",
    category: "Kurtas",
    status: "active",
    current_entity_id: entity,
    origin_entity_id: entity,
    business_product_code: "CK18-NV-M",
    color_note: "Navy",
    metadata: { colour: "Navy", size: "M", unit: "pcs" },
    created_at: now,
    updated_at: now,
  },
  {
    id: id(11),
    title: "Embroidered kurta",
    category: "Kurtas",
    status: "active",
    current_entity_id: entity,
    origin_entity_id: entity,
    business_product_code: "EK18-NV-M",
    color_note: "Navy",
    metadata: { colour: "Navy", size: "M", unit: "pcs" },
    created_at: now,
    updated_at: now,
  },
];
const supplier = {
  id: id(60),
  name: "Fixture Textiles",
  party_type: "supplier",
  supplier_code: "FT",
  phone: "",
  gstin: "legacy Unreviewed text",
  location: "Maharashtra",
  metadata: {},
  notes: "",
  updated_at: now,
  created_at: now,
};
const snapshot = {
  businessGroup: {
    id: id(2),
    name: "Fixture Studio",
    is_demo: false,
    business_type: "retail",
    created_at: now,
  },
  users: [
    {
      id: owner,
      name: "Fixture owner",
      role: "owner",
      default_company_entity_id: entity,
      created_at: now,
    },
  ],
  activeUserId: owner,
  activeEntityId: entity,
  companyEntities: [
    {
      id: entity,
      name: "Fixture branch",
      business_group_id: id(2),
      legal_name: "Fixture Legal",
      entity_type: "retail",
      owner_user_id: owner,
      created_at: now,
    },
  ],
  locations,
  products,
  parties: [supplier],
  inventoryUnits: [],
  itemMasters: [],
  media: [],
  purchases: [],
  purchaseLines: [],
  saleEntries: [],
  saleLines: [],
  jobs: [],
  jobIssueSlips: [],
  jobReceiveRecords: [],
  accounting: [],
  entityAccess: [],
  personProfiles: [],
};
const movement = (n, type, qty, date, reference, source, from, to) => ({
  id: id(n),
  product_id: id(10),
  title: "Cotton kurta",
  code: "CK18-NV-M",
  colour: "Navy",
  size: "M",
  unit: "pcs",
  movement_type: type,
  quantity: Math.abs(qty),
  signed_quantity: qty,
  from_location_id: from,
  to_location_id: to,
  from_name: from ? "Main Godown" : null,
  to_name: to ? "Main Godown" : null,
  created_at: date,
  actor_id: owner,
  source_id: source,
  reference,
  href: source
    ? type === "job_issue"
      ? `/production?job=${source}`
      : `/r/${source}`
    : null,
  worker: type === "job_issue" ? "Ramesh" : null,
});
const movements = [
  movement(
    43,
    "sale",
    -2,
    "2026-11-14T10:00:00Z",
    "SI-1042",
    id(33),
    location,
    null,
  ),
  movement(
    42,
    "job_issue",
    -6,
    "2026-11-03T10:00:00Z",
    "JI-501",
    id(31),
    location,
    null,
  ),
  movement(
    41,
    "inward",
    8,
    "2026-11-02T10:00:00Z",
    "PUR-1042",
    id(32),
    null,
    location,
  ),
  movement(
    40,
    "adjustment",
    4,
    "2026-11-01T10:00:00Z",
    null,
    null,
    null,
    location,
  ),
];
const worker = {
  ...supplier,
  id: id(61),
  name: "Ramesh",
  party_type: "karigar",
  supplier_code: "KAR-021",
  location: "",
  metadata: { workerType: "Individual", workTypes: ["Embroidery"] },
};
const customer = {
  id: id(62),
  name: "Meera Fixture",
  phone: "",
  type: "Retail",
  code: "CUS-062",
  contactNote: "Recorded preference",
  address: "",
  gstin: "",
  state: "",
  revision: 1,
};
products.push(
  {
    ...products[0],
    id: id(12),
    title: "Cotton kurta",
    business_product_code: "CK18",
    metadata: { unit: "pcs" },
  },
  {
    ...products[0],
    id: id(13),
    title: "Navy / L",
    business_product_code: "CK18-NV-L",
    parent_product_id: id(12),
    metadata: { colour: "Navy", size: "L", unit: "pcs" },
  },
);
products[0].parent_product_id = id(12);
snapshot.parties.push(worker);
const purchaseDoc = {
  id: id(32),
  recordId: id(32),
  form: "pe",
  confirmed: true,
  h: {
    company_entity_id: entity,
    party: supplier.id,
    supplier_name: supplier.name,
    vchr: "PUR-1042",
    bill_no: "PUR-1042",
    date: "2026-11-02",
    acc_date: "2026-11-02",
    godown: location,
    purchase_stage: "posted",
    buyer_gstin: "",
    supplier_gstin: "",
  },
  lines: [
    {
      id: id(101),
      pid: id(10),
      name: "Cotton kurta",
      code: "CK18-NV-M",
      qty: 8,
      unit: "pcs",
      rate: 100,
      disc: 0,
      gst: 0,
      hsn: "620520",
      note: "",
    },
  ],
  conf: {},
  history: [],
};
snapshot.purchases = [
  {
    id: id(32),
    company_entity_id: entity,
    supplier_id: supplier.id,
    invoice_number: "PUR-1042",
    invoice_date: "2026-11-02",
    status: "confirmed",
    subtotal: 800,
    tax_total: 0,
    total: 800,
    raw_ocr_payload: { voucher_document: purchaseDoc },
    created_by: owner,
    created_at: "2026-11-02T10:00:00Z",
  },
];
snapshot.purchaseLines = [
  {
    id: id(101),
    purchase_entry_id: id(32),
    product_id: id(10),
    raw_description: "Cotton kurta",
    quantity: 8,
    unit: "pcs",
    rate: 100,
    line_total: 800,
    gst_rate: 0,
    hsn_code: "620520",
  },
];
snapshot.saleEntries = [
  {
    id: id(33),
    company_entity_id: entity,
    customer_id: customer.id,
    customer_name: customer.name,
    salesperson_id: owner,
    invoice_number: "SI-1042",
    sale_date: "2026-11-14",
    status: "confirmed",
    total: 2000,
    subtotal: 2000,
    tax_total: 0,
    discount_total: 0,
    created_at: "2026-11-14T10:00:00Z",
  },
];
snapshot.saleLines = [
  {
    id: id(102),
    sale_entry_id: id(33),
    product_id: id(10),
    quantity: 2,
    selling_price: 1000,
    discount: 0,
    line_total: 2000,
  },
];
snapshot.jobs = [
  {
    id: id(31),
    product_id: id(10),
    assigned_party_id: worker.id,
    stage: "Embroidery",
    status: "completed",
    created_by: owner,
    created_at: "2026-11-03T10:00:00Z",
  },
];
snapshot.jobIssueSlips = [
  {
    id: id(42),
    job_id: id(31),
    slip_number: "JI-501",
    issued_to_party_id: worker.id,
    product_id: id(10),
    quantity: 6,
    instructions: "Recorded border",
    issue_date: "2026-11-03",
    issued_by: owner,
  },
];
snapshot.jobReceiveRecords = [
  {
    id: id(44),
    job_id: id(31),
    output_product_id: id(11),
    received_date: "2026-11-10",
    quantity_received: 6,
    quantity_rejected: 0,
    received_location_id: location,
    received_by: owner,
  },
];
const ruleBase = {
  version: 2,
  fields: ["design", "colour"],
  separator: "-",
  supplierLabels: {},
  productLabels: {},
  colourLabels: {},
  groups: {
    finished: { fields: ["design", "colour", "size"], separator: "-" },
    material: { fields: ["design"], separator: "" },
  },
};
let browser;
(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const authenticated = process.env.MORE_TEST_AUTHENTICATED === "1";
  if (authenticated) {
    assert.equal(base, "http://127.0.0.1:3224", "Use the isolated V3 Supabase test origin");
    const { localReview } = await import("./purchase-local-target.mjs");
    const login = await context.newPage();
    await login.goto(base + "/login", { waitUntil: "networkidle" });
    await login.locator('input[type="email"]').fill(localReview.email);
    await login.locator('input[autocomplete="current-password"]').fill(localReview.password);
    const submit = login.getByRole("button", { name: "Log in", exact: true });
    await expect(submit).toBeEnabled();
    await submit.click();
    await login.waitForURL(url => url.pathname !== "/login");
    const response = await context.request.get(base + "/api/auth/me");
    assert.equal((await response.json()).user.businessName, "Local Purchase Review · Fictional");
    await login.close();
  } else {
    await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  }
  await context.addInitScript(
    ({ owner, business, entity, snapshot }) => {
      localStorage.setItem(
        "satvaseekr-dev-auth-user",
        JSON.stringify({
          id: owner,
          email: "owner@example.test",
          name: "Fixture owner",
          businessId: business,
          businessName: "Fixture Studio",
          role: "owner",
          source: "development",
        }),
      );
      localStorage.setItem(
        "satvaseekr_os_local_data_v1",
        JSON.stringify({
          ...snapshot,
          isSyntheticDemo: true,
          businessGroup: {
            ...snapshot.businessGroup,
            id: "demo-palki-2026",
            is_demo: true,
          },
        }),
      );
    },
    { owner, business: id(1), entity, snapshot },
  );
  const unauthenticated = await Promise.all(
    [
      "/api/workspace/business-details",
      "/api/workspace/stock",
      "/api/workspace/contacts",
      "/api/workspace/employees/history",
      "/api/workspace/worker-records",
      "/api/workspace/production-records",
      "/api/sales/invoices",
    ].map(async (path) => ({
      path,
      status: (await fetch(base + path)).status,
    })),
  );
  assert(
    unauthenticated.every((row) => row.status === 401),
    "Real, unmocked read endpoints must reject unauthenticated requests",
  );
  // Compiling the next fixture route can trigger Fast Refresh on the page being left.
  await context.routeWebSocket("**/_next/webpack-hmr*", () => {});
  const page = await context.newPage(),
    errors = [],
    writes = [];
  let expectedNetworkAborts=0;const observedExpectedNetworkFailures=[];
  page.on("pageerror", (error) => { errors.push(error.message); console.error(error.message); });
  page.on("console",message=>{if(message.type()!=="error")return;if(/net::ERR_FAILED/.test(message.text())&&expectedNetworkAborts>0){expectedNetworkAborts--;observedExpectedNetworkFailures.push({message:message.text(),url:message.location().url,reason:"Intentional lost-response replay test"});return;}if(!/Failed to load resource: the server responded with a status of (403|409|503)/.test(message.text()))errors.push(message.text());});
  page.setDefaultTimeout(25000);
  page.setDefaultNavigationTimeout(120000);
  let contacts = [supplier, worker],
    count = 1,
    bridgeFail = false,
    stockFail = false,
    pricingEligible = false,
    contactConflict = false,
    profile = {
      entity,
      businessName: "Fixture Studio",
      legalName: "Fixture Legal",
      address: "Recorded billing address",
      state: "27",
      gstStatus: "Not set",
      gstin: "",
      defaultGodown: location,
      revision: 0,
    },
    rule = structuredClone(ruleBase),
    revision = 1,
    profileSaves = new Map(),
    ruleSaves = new Map(),
    loseProfile = false,
    profileConflict = false;
  const printJobs=new Map();
  const employees=[{id:id(90),company_entity_id:entity,code:"EMP-01",name:"Fixture employee",role_label:"Stock assistant",phone:"",status:"active",revision:1}];
  const customers=[structuredClone(customer)];
  const defaultPrices=new Map([[id(10),1050],[id(13),1150]]),priceHistory=new Map(),priceOperations=new Map();
  const connections = () =>
    Array.from({ length: count }, (_, i) => ({
      id: id(70 + i),
      name: i === 0 ? "TallyPrime" : `Accounting connection ${i + 1}`,
      provider: i === 0 ? "tally" : "custom",
      status: "connected",
      statusLabel: "Connected",
      company:
        i === 0 ? "Fixture accounting company" : `Fixture company ${i + 1}`,
      deviceName: "Fixture computer",
    }));
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      p = url.pathname,
      b = request.method() === "POST" ? request.postDataJSON() : null;
    if (authenticated && p === "/api/auth/me" && request.method() === "GET") return route.continue();
    if (b) writes.push({ path: p, body: b });
    const ok = (json) => route.fulfill({ json }),
      fail = (status, error, extra = {}) =>
        route.fulfill({ status, json: { error, ...extra } });
    if (p === "/api/auth/session")
      return ok({
        user: {
          id: owner,
          email: "owner@example.test",
          name: "Fixture owner",
          businessId: id(1),
          businessName: "Fixture Studio",
          role: "owner",
          source: "development",
        },
      });
    if (p === "/api/workspace/bootstrap")
      return ok({
        user: { id: owner, role: "owner" },
        business: snapshot.businessGroup,
        entities: [
          {
            id: entity,
            name: "Fixture branch",
            default_godown_id: profile.defaultGodown,
          },
        ],
        locations,
        activeEntityId: entity,
      });
    if (p === "/api/operational/query")
      return ok({ ok: true, complete: true, data: snapshot });
    if (p === "/api/purchase-invoices/worklist")
      return ok({
        drafts: [],
        receipts:
          b.stage === "posted" &&
          (!b.search ||
            ["Fixture Textiles", "PUR-1042", "CK18-NV-M"]
              .join(" ")
              .toLowerCase()
              .includes(b.search.toLowerCase()))
            ? [
                {
                  draft_id: id(32),
                  purchase_id: id(32),
                  document: purchaseDoc,
                  stage: "posted",
                  received_at: "2026-11-02T10:00:00Z",
                  item_count: 1,
                },
              ]
            : [],
        discarded: [],
        resolved: [],
        cleanup: [],
        next: null,
      });
    if (p === "/api/purchase-invoices/linked-records" && url.searchParams.get("purchase") === id(32))
      return ok({purchase:{id:id(32), invoice:"PUR-1042", date:purchaseDoc.h.date, total:800, document:purchaseDoc, locations}, events:[]});
    if (p === "/api/sales/home" && url.searchParams.get("records") === "invoices")
      return ok({version:1, invoices:[], total:0, counts:{All:0, Outstanding:0, Paid:0}, outstandingTotal:0, pageSize:20,
        legacy:[{id:id(33), invoice_number:"SI-1042", customer_name:customer.name, total:2000, status:"confirmed"}], legacyTotal:1});
    if (p === "/api/sales/invoices")
      return ok({
        rows: [
          {
            id: id(33),
            reference: "SI-1042",
            customer: customer.name,
            date: "2026-11-14",
            status: "confirmed",
            total: 2000,
            href: `/r/${id(33)}`,
          },
        ],
        next: null,
      });
    if (p === "/api/bridge/printers") return ok({printers:[{id:id(140),name:"Default label printer",purpose:"labels",online:true}]});
    if (p === "/api/bridge/print-jobs" && b) { if(!printJobs.has(b.idempotencyKey))printJobs.set(b.idempotencyKey,b);return ok({id:id(141),status:"queued",quantity:b.labels.reduce((n,row)=>n+row.copies,0),duplicate:printJobs.get(b.idempotencyKey)!==b}); }
    if (p === "/api/item-master") {
      if(b&&!pricingEligible)return fail(409,"Existing stock pricing is protected.");
      if(b){if(priceOperations.has(b.operationId))return ok(priceOperations.get(b.operationId));const before=defaultPrices.get(b.product);defaultPrices.set(b.product,b.amount);const saved={id:b.operationId,at:now,actor:"Fixture owner",action:"price",before,after:b.amount};priceHistory.set(b.product,[saved,...(priceHistory.get(b.product)||[])]);priceOperations.set(b.operationId,saved);return ok(saved);}
      if (!url.searchParams.has("product"))
        return ok({
          rows: [
            {
              id: id(12),
              title: "Cotton kurta",
              code: "CK18",
              category: "Kurtas",
              status: "active",
              available: 8,
              unit: "pcs",
            },
          ],
          next: null,
          at: now,
          branch: "Fixture branch",
          canCreate: true,
        });
      const pid = url.searchParams.get("product"),
        product = products.find((row) => row.id === pid);
      return ok({
        id: pid,
        parentId: pid === id(12) ? null : id(12),
        defaultPrice:defaultPrices.get(pid)??null,
        code: product?.business_product_code,
        barcode: null,
        status: "active",
        unit: "pcs",
        branch: "Fixture branch",
        aliases: [],
        variants: [
          {
            id: id(12),
            title: "Cotton kurta",
            code: "CK18",
            selected: pid === id(12),
          },
          {
            id: id(10),
            title: "Navy / M",
            colour: "Navy",
            size: "M",
            code: "CK18-NV-M",
            defaultPrice:defaultPrices.get(id(10)),
            selected: pid === id(10),
            available: 4,
            unit: "pcs",
          },
          {
            id: id(13),
            title: "Navy / L",
            colour: "Navy",
            size: "L",
            code: "CK18-NV-L",
            defaultPrice:defaultPrices.get(id(13)),
            selected: pid === id(13),
            available: 4,
            unit: "pcs",
          },
        ],
        price: {
          amount: 1050,
          source: "Product default selling price",
          editable: pricingEligible,
          reason: pricingEligible?null:"Stock-specific rates or older unpriced pieces protect existing inventory. Use the authorised pricing workflow.",
          revision: 1,
        },
        history: priceHistory.get(pid)||[],
      });
    }
    if (p === "/api/internal/product-analysis" && detailedAttributes && url.searchParams.get("view") === "preview") {
      assert.equal(url.searchParams.get("product"), id(12));
      assert.equal(url.searchParams.get("asset"), "set_photo");
      assert.equal(url.searchParams.get("profile"), savedProfile.profile_id);
      return ok({
        productId: id(12), profileId: savedProfile.profile_id, assetId: "set_photo",
        preview: extractionPreview(savedAnalysis),
        imageUrl: `/api/products/${id(12)}/passport/photo/set_photo?profile=${savedProfile.profile_id}&view=oriented_source`,
      });
    }
    if (/\/api\/products\/[^/]+\/passport\/(legacy-photo|photo)\//.test(p))
      return route.fulfill({
        contentType: "image/png",
        body: readFileSync("public/visual-decomposition/kurta_front.png"),
      });
    if (/\/api\/products\/[^/]+\/passport$/.test(p)) {
      const pid = p.split("/")[3],
        product = products.find((row) => row.id === pid);
      if (url.searchParams.get("view") === "stock")
        return ok({
          at: now,
          locations: locations.map((row) => ({
            id: row.id,
            name: row.name,
            here: row.id === location,
            onHand: !pricingEligible&&row.id === location ? 4 : 0,
            available: !pricingEligible&&row.id === location ? 4 : 0,
            reserved: 0,
            held: 0,
            overlap: 0,
            unavailable: 0,
            additive: true,
          })),
          custody: [],
        });
      const target = { component_id: "fixture-body", region_id: null },
        observation = {
          observation_id: "fixture-colour",
          target,
          attribute_key: "colour.primary",
          availability: "value",
          value: "navy",
        };
      return ok({
        product: {
          id: pid,
          title: pid === id(10) ? "Navy / M" : product?.title || "Cotton kurta",
          code: product?.business_product_code || "CK18",
          category: "kurta",
          entity,
          location,
          legacyColour: "Navy",
        },
        canEdit: true,
        canInspect: detailedAttributes,
        profiles: detailedAttributes ? [{ id: savedProfile.profile_id, scope: "design" }] : [],
        profile: detailedAttributes ? {
          ...savedProfile,
          subject: { ...savedProfile.subject, scope: "design", item_id: pid, variant_id: null },
        } : null,
        gallery: detailedAttributes ? [{
          id: "set_photo", source: "capture", role: "overview", main: true,
          ...Object.fromEntries(["thumbnail","display","original"].map(view => [view,
            `/api/products/${pid}/passport/photo/set_photo?profile=${savedProfile.profile_id}&view=${view}`])),
        }] : [
          {
            id: "legacy:fixture",
            source: "legacy",
            role: "overview",
            main: true,
            thumbnail: `/api/products/${pid}/passport/legacy-photo/fixture`,
            display: `/api/products/${pid}/passport/legacy-photo/fixture`,
            original: `/api/products/${pid}/passport/legacy-photo/fixture`,
          },
        ],
        knowledge: {
          version: 1,
          scope: null,
          revision: 1,
          fields: [observation,...(detailedAttributes ? [
            {...observation,observation_id:"fixture-motif",attribute_key:"motif.family",value:"floral"},
            {...observation,observation_id:"fixture-border",attribute_key:"border.visual_width",value:"narrow"},
            {...observation,observation_id:"fixture-fabric",attribute_key:"materials.fabric_name",value:"cotton"},
          ] : [])].map(selected=>({key:JSON.stringify([target.component_id,target.region_id,selected.attribute_key]),attribute:selected.attribute_key,target,selected,suggestions:[],conflicts:[]})),
          legacy: { status: "available", claims: [] },
        },
      });
    }
    if (/\/api\/products\/[^/]+\/tax-profile$/.test(p))
      return ok({ canReview: false, category: "kurta", profiles: [] });
    if (p === "/api/sales/customer-profile") {let current=customers.find(row=>row.id===(b?.customer||url.searchParams.get("customer")))||customer;if(b){Object.assign(current,b.doc,{revision:current.revision+1});}return ok({customer:current,purchases:[],notes:[],orders:[]});}
    if (p === "/api/workspace/employees/history")
      return ok({
        rows: [
          {
            id: id(91),
            event_type: "purchase_recorded",
            created_at: "2026-11-02T10:00:00Z",
            actor_user_id: owner,
            actor_name:"Fixture owner",
            reference: "PUR-1042",
            href: `/r/${id(32)}`,
          },
        ],
        next: null,
      });
    if (p === "/api/workspace/worker-records" && url.searchParams.get("worker") !== id(61)) return ok({rows:[],next:null});
    if (p === "/api/workspace/worker-records")
      return ok({
        rows: [
          {
            id: id(42),
            kind: "issue",
            lines:[{name:"Cotton kurta",quantity:6,unit:"pcs"}],
            reference: "JI-501",
            at: "2026-11-03T10:00:00Z",
            href: `/r/${id(42)}`,
          },
          {
            id: id(44),
            kind: "receipt",
            lines:[{name:"Embroidered kurta",quantity:6,unit:"pcs"}],
            reference: "Work receipt",
            at: "2026-11-10T10:00:00Z",
            href: `/r/${id(44)}`,
          },
        ],
        next: null,
      });
    if (p === "/api/production/home" && url.searchParams.get("worker") !== id(61)) return ok({jobs:[],nextCursor:null,account:{recognised:0,paid:0,due:0,unknown:0}});
    if (p === "/api/production/home")
      return ok({
        jobs: [],
        nextCursor: null,
        account: { recognised: 1200, paid: 500, due: 700, unknown: 0 },
      });
    if (p === "/api/bridge/status")
      return bridgeFail
        ? fail(503, "Connection status unavailable.")
        : ok({
            connections: connections(),
            online: true,
            canManage: true,
            attention: 0,
            deviceDetails: [],
            company: null,
            erp: null,
            jobs: { pending: 0, running: 0, failed: 0 },
            failures: [],
          });
    if (p.startsWith("/api/bridge/erp/"))
      return ok({
        connection: {
          ...connections()[0],
          name: "Fixture accounting company",
          facts: [],
          deviceOnline: true,
          config: { company: "Fixture accounting company" },
          mode: "bridge_local_http",
          modeLabel: "Threadflo Bridge",
          error: null,
          lastSyncAt: null,
        },
      });
    if (p === "/api/workspace/locations") return ok({ locations, next: null });
    if (p === "/api/workspace/stock") {
      if (stockFail) return fail(403, "Stock is not available in this branch.");
      const view = url.searchParams.get("view"),
        q = (url.searchParams.get("q") || "").toLowerCase();
      if (view === "movements")
        return ok({
          rows: movements.filter(
            (row) =>
              (!url.searchParams.get("product")||url.searchParams.get("product")===row.product_id) &&
              (!url.searchParams.get("location") ||
                url.searchParams.get("location") === location) &&
              [row.title, row.reference, row.code]
                .join(" ")
                .toLowerCase()
                .includes(q),
          ),
          next: null,
        });
      if (view === "barcodes")
        return ok({
          rows: [
            {
              id: id(110),
              barcode: "UF-0001841",
              quantity: 1,
              status: "in_stock",
              location_id: location,
            },
            {
              id: id(111),
              barcode: "UF-0001842",
              quantity: 1,
              status: "in_stock",
              location_id: location,
            },
            {id:id(112),barcode:"UF-0001843",quantity:1,status:"in_stock",location_id:location},
            {id:id(113),barcode:"UF-0001844",quantity:1,status:"in_stock",location_id:location},
          ],
          next: null,
        });
      if (view === "journey")
        return ok({
          product: {
            id: id(10),
            title: "Cotton kurta",
            code: "CK18-NV-M",
            colour: "Navy",
            size: "M",
          },
          stock: {
            at: now,
            locations: [
              {
                id: location,
                name: "Main Godown",
                onHand: 4,
                available: 4,
                reserved: 0,
                held: 0,
                overlap: 0,
                unavailable: 0,
                additive: true,
              },
            ],
            custody: [],
          },
          branches: [
            {
              id: id(31),
              reference: "JI-501",
              status: "completed",
              consumed: 6,
              outputs: [
                {
                  id: id(11),
                  name: "Embroidered kurta",
                  quantity: 6,
                  unit: "pcs",
                },
              ],
            },
          ],
        });
      return ok({
        rows:
          url.searchParams.get("location")!==second&&(!q || "cotton kurta ck18-nv-m navy m".includes(q))
            ? [
                {
                  id: id(10),
                  title: "Cotton kurta",
                  family: id(12),
                  design: "Cotton kurta",
                  design_code: "CK18",
                  code: "CK18-NV-M",
                  colour: "Navy",
                  size: "M",
                  unit: "pcs",
                  available: 4,
                },
                {id:id(13),title:"Navy / L",family:id(12),design:"Cotton kurta",design_code:"CK18",code:"CK18-NV-L",colour:"Navy",size:"L",unit:"pcs",available:4},
              ]
            : [],
        next: null,
      });
    }
    if (p === "/api/capture/profiles") return ok({rows:(url.searchParams.get("ids")||"").split(",").filter(Boolean).map(productId=>({productId,profileId:"fixture",selected:[],photoUrl:"/visual-decomposition/kurta_front.png"}))});
    if (p === "/api/workspace/business-details") {
      if (b) {
        if (profileConflict)
          return fail(
            409,
            "Business details changed elsewhere. Reload before editing.",
          );
        if (profileSaves.has(b.operationId))
          return ok({
            profile: profileSaves.get(b.operationId),
            editable: true,
          });
        profile = { ...b.profile, revision: profile.revision + 1 };
        profileSaves.set(b.operationId, profile);
        if (loseProfile) {
          loseProfile = false;
          expectedNetworkAborts++;
          return route.abort("failed");
        }
      }
      return ok({ profile, editable: true });
    }
    if (p === "/api/item-naming") {
      if (b) {
        if (ruleSaves.has(b.operationId))
          return ok(ruleSaves.get(b.operationId));
        if (b.revision !== revision)
          return fail(409, "Naming rules changed. Reload before editing.");
        rule = b.rule;
        revision++;
        ruleSaves.set(b.operationId, { rule, revision });
      }
      return ok({ rule, revision, editable: true, groupRules: true });
    }
    if (p === "/api/item-code-lookup")
      return ok({
        rows:
          url.searchParams.get("code") === "OLD-CK"
            ? [
                {
                  id: id(10),
                  title: "Cotton kurta",
                  code: "CK18-NV-M",
                  colour: "Navy",
                  size: "M",
                  alias: true,
                },
                {
                  id: id(11),
                  title: "Embroidered kurta",
                  code: "EK18-NV-M",
                  colour: "Navy",
                  size: "M",
                  alias: true,
                },
              ]
            : [],
        next: null,
      });
    if (p === "/api/workspace/production-records") {
      const tab = url.searchParams.get("tab") || "orders";
      if (url.searchParams.has("id"))
        return ok({
          kind: url.searchParams.get("kind"),
          document: {
            id: id(50),
            entity,
            reference: "PO-501",
            name: "Navy finishing",
            workType: "Embroidery",
            status: "closed",
            due: "",
            revision: 1,
            items: [
              {
                id: id(51),
                description: "Cotton kurta",
                quantity: 6,
                unit: "pcs",
                instructions: {
                  text: "Recorded border",
                  version: 1,
                  attachmentIds: [],
                },
              },
            ],
          },
        });
      return ok({
        rows: [
          {
            id: id(50),
            kind:
              tab === "orders"
                ? "order"
                : tab === "issues"
                  ? "issue"
                  : "transfer",
            reference:
              tab === "orders"
                ? "PO-501"
                : tab === "issues"
                  ? "JI-501"
                  : "GT-501",
            title:
              tab === "orders"
                ? "Navy finishing"
                : tab === "issues"
                  ? "Embroidery"
                  : "Godown transfer",
            status: tab === "transfers" ? "arrived" : "closed",
            worker: tab === "issues" ? "Ramesh" : null,
            origin: tab === "transfers" ? "Main Godown" : null,
            destination: tab === "transfers" ? "Showroom" : null,
            quantities: [{name:"Cotton kurta", quantity:6, unit:"pcs"}],
            at: now,
            href:
              tab === "orders"
                ? `/more/production/source/order/${id(50)}`
                : `/r/${id(50)}`,
          },
        ],
        next: null,
      });
    }
    if(p==="/api/workspace/employees"){if(b){const old=employees.find(row=>row.id===b.id);const employee={...old,...b,role_label:b.role,code:old?.code||"EMP-02",company_entity_id:entity,revision:b.revision+1};const index=employees.findIndex(row=>row.id===b.id);if(index<0)employees.push(employee);else employees[index]=employee;return ok({employee});}return ok({employees:employees.filter(row=>row.name.toLowerCase().includes((url.searchParams.get("q")||"").toLowerCase())),next:null});}
    if (p === "/api/workspace/contacts") {
      if (url.searchParams.has("kind"))
        return ok({
          rows: contacts.filter(
            (row) =>
              (url.searchParams.get("kind") === "suppliers"
                ? row.party_type === "supplier"
                : row.party_type === "karigar") &&
              row.name
                .toLowerCase()
                .includes((url.searchParams.get("q") || "").toLowerCase()),
          ),
          next: null,
          canWrite: true,
        });
      if (url.searchParams.get("duplicates"))
        return ok({
          candidates: contacts.filter(
            (row) => row.name === url.searchParams.get("name"),
          ),
        });
      if (b) {
        if (contactConflict)
          return fail(409, "Contact changed elsewhere. Reload before editing.");
        const contact = {
          ...(contacts.find(row=>row.id===b.id)||{...supplier,metadata:{},gstin:"",supplier_code:b.type==="supplier"?"SUP-NEW":"KAR-NEW"}),
          ...b,
          party_type: b.type,
          notes:b.note,
          metadata: {
            ...supplier.metadata,
            gstRegistration: b.gstStatus,
            stateCode: b.state,
            workerType: b.workerType,
            workTypes: b.workTypes,
          },
          updated_at: now,
        };
        const index = contacts.findIndex((row) => row.id === b.id);
        if (index >= 0) contacts[index] = contact;
        else contacts.push(contact);
        return ok(contact);
      }
      return ok(
        contacts.find((row) => row.id === url.searchParams.get("id")) ||
          supplier,
      );
    }
    if(p==="/api/workspace/party-account"&&url.searchParams.get("kind")==="customer")return ok({contact:customers.find(row=>row.id===url.searchParams.get("party"))||customer,summary:{balanceDue:0,refundDue:1050,returnCredit:1050,refundRecorded:0,spendableCredit:0,invoices:1},entries:[{key:"customer-return",kind:"return",invoice_id:id(33),source_id:id(33),reference:"SR-104",mode:"Refund due",date:"2026-11-21",amount:1050,balance:null,status:"Recorded"}],next:null});
    if(p==="/api/workspace/party-account"&&url.searchParams.get("party")!==supplier.id)return ok({contact:contacts.find(row=>row.id===url.searchParams.get("party")),summary:{balanceDue:0,purchases:0,payments:0,creditsApplied:0,supplierCredit:0,invoices:0},entries:[],next:null});
    if (p === "/api/workspace/party-account")
      return ok({
        contact: {
          id: supplier.id,
          name: supplier.name,
          phone: "",
          code: "FT",
          type: "Supplier",
        },
        summary: {
          balanceDue: 600,
          purchases: 1000,
          payments: 300,
          creditsApplied: 100,
          supplierCredit: 0,
          invoices: 1,
        },
        entries: [
          {
            key: "purchase:fixture",
            kind: "purchase",
            invoice_id: id(32),
            source_id: id(32),
            reference: "PUR-1042",
            date: "2026-11-02",
            amount: 1000,
            balance: 600,
            due_date: "2026-12-02",
            status: "Recorded",
          },
        ],
        next: null,
      });
    if(p==="/api/workspace/customers"){if(b){const row={...b.doc,id:b.id,code:"CUS-02",revision:1};customers.push(row);return ok({customer:row});}const q=(url.searchParams.get("q")||"").toLowerCase();return ok({customers:customers.filter(row=>[row.name,row.phone,row.code].join(" ").toLowerCase().includes(q)),next:null});}
    return fail(503, "Unmocked request blocked in isolated QA");
  });
  async function goto(path) {
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await expect(page.locator("h1").first()).toBeVisible();
  }
  const captures=[];
  const screenshotStates={"more-collapsed": ["2567:5372", "More"], "more-expanded": ["2694:7938", "More"], "connection-detail": ["2691:29094", "TallyPrime"], "connections-four": ["2691:29082", "Connections"], "connections-0": ["2567:5372", "More"], "connections-3": ["2694:7938", "More"], "settings": ["2698:7966", "Settings"], "business-details": ["2701:7989", "Business details"], "business-legal": ["2706:8156", "Business details"], "business-edit": ["2706:8237", "Business details"], "codes-overview": ["2713:8717", "Codes & names"], "codes-edit": ["2714:9016", "Codes & names"], "codes-review": ["2713:8767", "Codes & names"], "code-ambiguous": ["2713:8797", "Codes & names"], "godowns": ["2673:7473", "Godowns"], "godown-zero": ["2677:7552", "Godowns"], "godown-permission-denied": ["2673:7473", "Godowns"], "movements": ["2682:7601", "Stock movements"], "movements-filtered": ["2682:7715", "Stock movements"], "journey": ["2605:5759", "Stock journey"], "production-orders": ["2574:5427", "Production records"], "production-issues": ["2578:5450", "Production records"], "production-transfers": ["2578:5458", "Production records"], "production-source": [null, "PO-501"], "suppliers": ["2655:6811", "Suppliers"], "supplier-details": ["2658:6846", "Supplier details"], "supplier-tax-unknown": ["2658:6879", "Tax details"], "supplier-registered-unverified": ["2658:6879", "Tax details"], "supplier-account": ["2658:6867", "Supplier account"], "supplier-duplicate-review": ["2663:7074", "Check existing supplier"], "workers": ["2642:6365", "Job workers"], "worker-details": ["2645:6400", "Job worker details"], "worker-history": ["2645:6413", "Work history"], "worker-account": ["2645:6423", "Charges & payments"], "employees": ["2629:6107", "Employees"], "employee-details": ["2632:6107", "Employee details"], "employee-history": ["2635:6135", "Work history"], "customers": ["2616:5869", "Customers"], "customer-details": ["2619:5876", "Customer details"], "items": ["2580:5505", "Items"], "item-details": ["2582:5514", "Item details"], "variant-details": ["2588:5538", "Variant details"], "item-pricing-tax": ["2598:5617", "Pricing & tax"], "item-stock": ["2603:5729", "Stock & movements"], "item-barcodes": ["2592:5546", "Barcodes & labels"], "label-selection": ["2594:5571", "Print labels"], "purchase-records": ["2572:8959", "Purchase records"], "purchase-source": [null, null], "sales-invoices": [null, "Sales invoices"], "sales-invoice-source": [null, null]};
  async function chooseGst(scope,status){await scope.getByRole("button",{name:"GST status",exact:true}).click();await page.getByRole("dialog",{name:"GST registration",exact:true}).getByRole("button",{name:new RegExp("^"+status+" ")}).click();}
  async function chooseInline(label,name){await page.getByRole("combobox",{name:label,exact:true}).click();await page.getByRole("listbox",{name:label,exact:true}).getByRole("option",{name,exact:true}).click();}
  async function shot(name,state={}) {
    const configured=screenshotStates[name]||(name.startsWith("more-")?["2567:5372","More"]:null);
    assert(configured||state.node,`Missing Figma state mapping for ${name}`);
    const node=state.node||configured[0],heading=state.heading===undefined?configured?.[1]:state.heading;
    if(heading)await expect(page.getByRole("heading",{name:heading,exact:true})).toBeVisible();
    if(state.distinguishing)await expect(page.getByText(state.distinguishing,{exact:true})).toBeVisible();
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
    await expect(page.getByRole("status").filter({hasText:/^(Loading|Checking classification)/})).toHaveCount(0);
    assert.deepEqual(errors,[],`No runtime errors before ${name}`);
    await expect(page.getByText(/^(Checking balance|Checking availability)/)).toHaveCount(0);
    await page.locator("img:visible").evaluateAll(async images=>{await Promise.all(images.map(image=>image.decode().catch(()=>{})));});
    const viewport=page.viewportSize();
    const bytes=await page.screenshot({path:`${out}/${name}.png`,fullPage:false});
    captures.push({name,node,route:new URL(page.url()).pathname+new URL(page.url()).search,heading,viewport,sha256:createHash("sha256").update(bytes).digest("hex"),state:state.distinguishing||name,assertions:state.assertions||[heading],verified:true});
    writeFileSync(`${out}/captures.json`,JSON.stringify(captures,null,2));
  }
  if(!process.env.MORE_TEST_PARITY_ONLY){
  await goto("/more");
  await expect(page.locator(".tf-more-group")).toHaveCount(4);
  assert.equal(await page.locator(".tf-more-group .tf-row").count(), 12);
  for (const row of await page.locator(".tf-more-group .tf-row").all()) {
    const box = await row.boundingBox();
    assert(box && box.height >= 44, "Primary rows retain 44px touch targets");
  }
  const toggle = page.getByRole("button", { name: "Connections", exact: true });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.blur();
  await page
    .getByRole("button", { name: "Account and administration", exact: true })
    .click();
  const accountDialog = page.getByRole("dialog", {
    name: "Account",
    exact: true,
  });
  await expect(
    accountDialog.getByRole("link", {
      name: "Users and permissions",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    accountDialog.getByRole("link", {
      name: "Documents and numbering",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    accountDialog.getByRole("button", { name: "Log out", exact: true }),
  ).toBeVisible();
  await accountDialog
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await shot("more-collapsed");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(page.getByText("TallyPrime", { exact: true })).toBeVisible();
  const inlineProvider = page.getByRole("link", { name: "TallyPrime Connected", exact: true });
  await expect(inlineProvider).toBeVisible();
  const inlineTitle = await inlineProvider.getByText("TallyPrime", { exact: true }).boundingBox();
  const inlineStatus = await inlineProvider.getByText("Connected", { exact: true }).boundingBox();
  assert(inlineTitle && inlineStatus && inlineStatus.x > inlineTitle.x && Math.abs((inlineTitle.y + inlineTitle.height / 2) - (inlineStatus.y + inlineStatus.height / 2)) < 2);
  await shot("more-expanded");
  await page.getByText("TallyPrime", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "TallyPrime" })).toBeVisible();
  await expect(
    page.locator('[data-figma-node="2965:33941"] header').getByText("Fixture accounting company", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".more-tally-status .more-fact").filter({has:page.getByText("Company",{exact:true})}).first()).toContainText("Fixture accounting company");
  await shot("connection-detail");
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "More", exact: true }),
  ).toBeVisible();
  for (const n of [0, 3, 4]) {
    count = n;
    await page.reload({ waitUntil: "domcontentloaded" });
    if (n === 4) {
      await expect(
        page.getByRole("link", { name: "Connections", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("link", { name: "Connections", exact: true })
        .click();
      await expect(page.locator(".more-connection-row")).toHaveCount(4);
      await shot("connections-four");
      await goto("/more");
    } else {
      await page
        .getByRole("button", { name: "Connections", exact: true })
        .click();
      if (n === 0)
        await expect(
          page.getByText("No connections configured.", { exact: true }),
        ).toBeVisible();
      else await expect(page.getByRole("link", { name: /Connected$/ })).toHaveCount(3);
      await shot(`connections-${n}`);
    }
  }
  count = 1;
  bridgeFail = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(
    page.getByText("Connection status unavailable.", { exact: false }),
  ).toBeVisible();
  bridgeFail = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("TallyPrime", { exact: true })).toBeVisible();
  if (process.env.MORE_TEST_FAMILY === "home") {
    assert.deepEqual(errors, []);
    writeFileSync(out + "/results.json", JSON.stringify({ result: "PASS", testMode: "More home", captures: captures.length, environment: base, unauthenticated }, null, 2));
    await browser.close();
    console.log("PASS More home navigation, connected provider status, zero/three/four-provider routing, permissions and connection retry.");
    return;
  }
  await goto("/more/settings");
  const settingsLinks = page.locator('[data-figma-node="2965:38559"] .tf-directory-list a');
  await expect(settingsLinks).toHaveCount(2);
  await expect(settingsLinks.nth(0)).toHaveAttribute("href", "/more/settings/business");
  await expect(settingsLinks.nth(1)).toHaveAttribute("href", "/more/naming-logic");
  await shot("settings");
  await page
    .getByRole("link", {
      name: "Business details Business information and defaults",
    })
    .click();
  await expect(page.getByText("Fixture Studio", { exact: true })).toBeVisible();
  await shot("business-details");
  await page
    .getByRole("button", { name: "Legal & tax details", exact: false })
    .click();
  await expect(page.getByText("Fixture Legal", { exact: true })).toBeVisible();
  await shot("business-legal");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("Business name", { exact: true })
    .fill("Discarded change");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Fixture Studio", { exact: true })).toBeVisible();
  assert.equal(profileSaves.size, 0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("Business name", { exact: true })
    .fill("Saved Fixture Studio");
  await chooseInline("Default godown","North Godown");
  await shot("business-edit");
  loseProfile = true;
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Check / retry original save" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Check / retry original save" })
    .click();
  await expect(
    page.getByText("Saved Fixture Studio", { exact: true }),
  ).toBeVisible();
  assert.equal(
    profileSaves.size,
    1,
    "Lost response recovery reuses the operation",
  );
  await goto("/more/naming-logic");
  await expect(page.locator(".more-disclosure")).toHaveCount(3);
  await shot("codes-overview");
  await page
    .getByRole("button", { name: "Finished goods", exact: false })
    .click();
  await page.getByRole("button", { name: "Edit rule", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Review new version" }),
  ).toBeDisabled();
  await chooseInline("Separator","Slash ( / )");
  await shot("codes-edit");
  await page.getByRole("button", { name: "Review new version" }).click();
  await shot("codes-review");
  await page.getByRole("button", { name: "Save new version" }).click();
  await expect(
    page.getByText("New version saved.", { exact: false }),
  ).toBeVisible();
  assert.equal(ruleSaves.size, 1);
  await page
    .getByRole("button", { name: "Find by code", exact: false })
    .click();
  await page
    .getByRole("textbox", { name: "Enter exact item code or alias" })
    .fill("OLD-CK");
  await expect(
    page.getByText("2 matches · confirm the exact colour and size"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /kurta.*Retained alias/i }),
  ).toHaveCount(2);
  await shot("code-ambiguous");
  await goto("/more/locations");
  await chooseInline("Selected godown","Main Godown");
  await expect(page.getByText("4 pcs", { exact: true }).first()).toBeVisible();
  const beforeUrl = page.url();
  await chooseInline("Selected godown","North Godown");
  await expect(page.getByText("No stock records at this godown", { exact: true })).toBeVisible();
  assert.equal(new URL(page.url()).pathname, new URL(beforeUrl).pathname);
  await shot("godown-zero");
  await chooseInline("Selected godown","Main Godown");
  await expect(page.getByText("4 pcs", { exact: true }).first()).toBeVisible();
  await shot("godowns");
  assert.equal(
    writes.filter((row) => /stock|location/.test(row.path)).length,
    0,
  );
  await goto("/more/stock-movements");
  await expect(page.getByText("SI-1042 · Sale", { exact: true })).toBeVisible();
  await shot("movements");
  await chooseInline("Filter location","North Godown");
  await expect(page.getByText("No matching stock movements.")).toBeVisible();
  await chooseInline("Filter location","All locations");
  await page
    .getByRole("textbox", { name: "Search item or reference" })
    .fill("PUR-1042");
  await expect(page.locator(".more-record-row")).toHaveCount(1);
  await shot("movements-filtered");
  await goto(`/more/products/${id(10)}/journey`);
  await expect(page.getByText("6 input units used",{exact:true})).toBeVisible();
  await expect(page.getByText("6 pcs · Embroidered kurta ›")).toBeVisible();
  await expect(page.getByText("4 available · Main Godown")).toBeVisible();
  await shot("journey");
  await goto("/more/production");
  await expect(
    page.getByRole("tab", { name: "Orders", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("PO-501 · Navy finishing")).toBeVisible();
  await shot("production-orders");
  await page.getByRole("tab", { name: "Issues & receipts" }).click();
  await expect(page.getByText("JI-501 · Ramesh")).toBeVisible();
  await shot("production-issues");
  await page.getByRole("tab", { name: "Transfers" }).click();
  const transfer = page.getByRole("link", {name:/GT-501 · Arrived/});
  await expect(transfer).toContainText("Main Godown → Showroom");
  await expect(transfer).toContainText("6 pcs");
  await shot("production-transfers");
  await page.getByRole("tab", { name: "Orders", exact: true }).click();
  await page.getByText("PO-501 · Navy finishing").click();
  await expect(
    page.getByText("Recorded border", { exact: true }),
  ).toBeVisible();
  await shot("production-source");
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Orders", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  stockFail = true;
  await goto("/more/locations");
  await expect(
    page.getByText("Stock unavailable, not zero.", { exact: false }),
  ).toBeVisible();
  await shot("godown-permission-denied");
  stockFail = false;
  await page.getByRole("button", { name: "Retry stock" }).click();
  await chooseInline("Selected godown","Main Godown");
  await expect(page.getByText("4 pcs", { exact: true }).first()).toBeVisible();
  await goto("/more/suppliers");
  await expect(
    page.getByText("Fixture Textiles", { exact: true }),
  ).toBeVisible();
  await shot("suppliers");
  await page.getByText("Fixture Textiles", { exact: true }).click();
  await expect(page.getByRole("link", { name: /Supplier account/ }).getByText("₹600 due · 2 Dec 2026", { exact: true })).toBeVisible();
  await shot("supplier-details");
  await page.getByRole("button", { name: "Tax details", exact: false }).click();
  await expect(
    page.getByText("Not set", { exact: true }).first(),
  ).toBeVisible();
  await shot("supplier-tax-unknown");
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  let editor = page.getByRole("dialog", { name: "Edit supplier", exact: true });
  await editor
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  assert.equal(
    writes.filter((row) => row.path === "/api/workspace/contacts").at(-1).body
      .gstin,
    "legacy Unreviewed text",
    "An unrelated save preserves unknown GST text without uppercasing it",
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  editor = page.getByRole("dialog", { name: "Edit supplier", exact: true });
  await chooseGst(editor,"Registered");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(
    editor.getByText("Registered suppliers require a GSTIN."),
  ).toBeVisible();
  await editor.getByLabel("GSTIN *", { exact: true }).fill("27ABCDE1234F1Z5");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole("button", { name: "Tax details", exact: false }).click();
  const verificationRow = page.locator(".more-fact").filter({
    has: page.getByText("Verification", { exact: true }),
  });
  await expect(verificationRow.getByText("Not verified", { exact: true })).toBeVisible();
  const registration = page.locator("details").filter({
    has: page.getByText("GSTIN", { exact: true }),
  });
  await registration.getByText("On file", { exact: true }).click();
  await expect(registration.getByText("27ABCDE1234F1Z5", { exact: true })).toBeVisible();
  await registration.getByText("On file", { exact: true }).click();
  await shot("supplier-registered-unverified");
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.getByRole("link", { name: /Supplier account/ }).click();
  await expect(page.getByText("₹600", { exact: true })).toBeVisible();
  await shot("supplier-account");
  await goto("/more/suppliers");
  await page.getByRole("button", { name: "+ New", exact: true }).click();
  editor = page.getByRole("dialog", { name: "New supplier", exact: true });
  await expect(editor.getByRole("button",{name:"GST status",exact:true})).toContainText(
    "Not set",
  );
  await editor
    .getByLabel("Business name *", { exact: true })
    .fill("Fixture Textiles");
  const contactsBefore = writes.filter(
    (row) => row.path === "/api/workspace/contacts",
  ).length;
  await editor.getByRole("button", { name: "Save supplier" }).click();
  await expect(editor.getByText("A matching supplier was found", {exact:true})).toBeVisible();
  assert.equal(
    writes.filter((row) => row.path === "/api/workspace/contacts").length,
    contactsBefore,
  );
  await shot("supplier-duplicate-review");
  await editor.getByLabel("Review supplier match and other options").click();
  await editor.getByLabel("This is a different contact").click();
  await expect(editor.getByLabel("Business name *",{exact:true})).toBeVisible();
  await chooseGst(editor,"Unregistered");
  await editor.getByRole("button", { name: "Save supplier" }).click();
  await expect(editor).toHaveCount(0);
  assert.equal(
    writes.filter((row) => row.path === "/api/workspace/contacts").at(-1).body
      .gstStatus,
    "Unregistered",
  );
  await goto("/more/karigars");
  await expect(page.getByText("Ramesh", { exact: true })).toBeVisible();
  await shot("workers");
  await page.getByText("Ramesh", { exact: true }).click();
  await expect(page.getByRole("heading",{name:"Job worker details",exact:true})).toBeVisible();
  await shot("worker-details");
  assert.notEqual(captures.find(row=>row.name==="worker-details").sha256,captures.find(row=>row.name==="workers").sha256,"Worker detail capture must differ from directory");
  await page
    .getByRole("button", { name: "Work history", exact: false })
    .click();
  await expect(page.getByText("JI-501 · Issue", { exact: true })).toBeVisible();
  await expect(
    page.getByText("JR/" + id(44).replaceAll("-", "").toUpperCase() + " · Receipt", { exact: true }),
  ).toBeVisible();
  await shot("worker-history");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page
    .getByRole("button", { name: "Charges & payments", exact: false })
    .click();
  await expect(page.getByText("₹700", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", {name:"Approved balance", exact:true})).toBeVisible();
  await expect(page.getByRole("link", {name:"Record payment", exact:true})).toBeInViewport();
  await expect(page.getByText("Payments recorded", {exact:true})).toBeVisible();
  await shot("worker-account");
  await goto("/more/staff");
  await expect(
    page.getByText("Fixture employee", { exact: true }),
  ).toBeVisible();
  await shot("employees");
  await page.getByText("Fixture employee", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Employee details", exact: true }),
  ).toBeVisible();
  await shot("employee-details");
  await page
    .getByRole("button", { name: "Work history", exact: false })
    .click();
  await expect(
    page.getByRole("link", { name: /Purchase recorded.*Posted by Fixture owner/ }),
  ).toBeVisible();
  await shot("employee-history");
  await goto("/more/customers");
  await expect(page.getByText("Meera Fixture", { exact: true })).toBeVisible();
  await shot("customers");
  await page.getByText("Meera Fixture", { exact: true }).click();
  await expect(
    page.getByText("Recorded preference", { exact: true }),
  ).toBeVisible();
  await shot("customer-details");
  await goto("/more/products");
  await expect(page.locator(".im-directory-row").first()).toBeVisible();
  await shot("items");
  await page.locator(".im-directory-row").first().click();
  await expect(
    page.getByRole("heading", { name: "Item details", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Navy / M", { exact: true })).toBeVisible();
  await shot("item-details");
  await page.getByRole("link", { name: /Navy \/ M CK18/ }).click();
  await expect(
    page.getByRole("heading", { name: "Variant details", exact: true }),
  ).toBeVisible();
  await shot("variant-details");
  await page
    .getByRole("button", { name: "Selling price", exact: false })
    .click();
  await expect(page.getByText("₹1,050", { exact: true })).toBeVisible();
  await shot("item-pricing-tax");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page
    .getByRole("button", { name: /pcs available|pieces available/ })
    .click();
  await expect(page.getByText("4 pieces available", { exact: true })).toBeVisible();
  await shot("item-stock");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Item options", exact: true }).click();
  await page
    .getByRole("button", { name: "Barcodes & labels", exact: false })
    .click();
  await expect(page.getByText("UF-0001841", { exact: true })).toBeVisible();
  await shot("item-barcodes");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Print labels", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Print labels", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button",{name:"Send 4 labels",exact:true})).toBeVisible();
  await expect(page.getByLabel("Printer",{exact:true})).toHaveValue(id(140));
  await page.evaluate(async()=>{await Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));});
  const sheet=await page.getByRole("dialog",{name:"Print labels",exact:true}).boundingBox();
  assert(sheet&&sheet.y>=0&&sheet.y+sheet.height<=844,"The complete settled print sheet fits the viewport");
  await shot("label-selection");
  await page.getByRole("button",{name:"Send 4 labels",exact:true}).click();
  await expect(page.getByText(/4 labels sent to the printer/)).toBeVisible();
  assert.deepEqual([...printJobs.values()][0].labels.map(row=>row.fields.inventory_unit_id),[110,111,112,113].map(id));
  assert([...printJobs.values()][0].labels.every(row=>row.copies===1));
  await page.getByRole("button",{name:"Send 4 labels",exact:true}).click();await expect(page.getByText(/Already sent to the printer/)).toBeVisible();assert.equal(printJobs.size,1,"Retrying the same label send reuses the Bridge job");
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await goto("/more/purchases");
  await expect(
    page.getByText("PUR-1042 · Fixture Textiles", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Search supplier, invoice or item code" })
    .fill("PUR-1042");
  await page.getByRole("textbox",{name:"Search supplier, invoice or item code",exact:true}).blur();
  const registerRow=page.getByRole('link',{name:/PUR-1042 · Fixture Textiles/});
  assert.deepEqual(await registerRow.evaluate(node=>({radius:getComputedStyle(node).borderRadius,top:getComputedStyle(node).borderTopWidth,bottom:getComputedStyle(node).borderBottomWidth})),{radius:'0px',top:'0px',bottom:'1px'},'Purchase records use divider rows');
  await shot("purchase-records");
  await registerRow.click();
  await page.waitForURL(url => url.pathname === `/more/purchases/${id(32)}`);
  await expect(page.getByRole("heading", {name:"Purchase details",exact:true})).toBeVisible();
  await expect(page.getByRole("link", {name:/Open purchase record/})).toHaveAttribute("href", `/r/${id(32)}`);
  await shot("purchase-source");
  await page.getByRole("link", {name:"Back",exact:true}).click();
  await page.waitForURL(url => url.pathname === "/more/purchases" && url.searchParams.get("q") === "PUR-1042");
  await expect(
    page.getByRole("textbox", { name: "Search supplier, invoice or item code" }),
  ).toHaveValue("PUR-1042");
  assert.equal(
    writes.filter((row) => row.path === "/api/operational/commit").length,
    0,
  );
  await goto("/sales/history?issued=1");
  await expect(page.getByRole("heading",{name:"Recent invoices",exact:true})).toBeVisible();
  await shot("sales-invoices");
  await page.getByText("Earlier source records (1)",{exact:true}).click();
  await page.getByRole("link",{name:/SI-1042.*Meera Fixture/}).click();
  await page.waitForURL((url) => url.pathname === `/r/${id(33)}`);
  await shot("sales-invoice-source");
  }
  await require("./more-parity-states.cjs")({page,expect,assert,id,entity,location,second,goto,shot,chooseInline,chooseGst,contacts,customers,employees,defaultPrices,seedProfile:patch=>{profile={...profile,...patch};},seedRule:()=>{rule=structuredClone(ruleBase);revision=1;ruleSaves.clear();},setPricingEligible:value=>{pricingEligible=value;},setDetailedAttributes:value=>{detailedAttributes=value;}});
  for (const width of [320, 360, 412, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await goto("/more");
    await expect(page.locator(".tf-more-group")).toHaveCount(4);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
      false,
      `No horizontal overflow at ${width}`,
    );
    await shot(`more-${width}`);
  }
  assert.deepEqual(errors, []);
  writeFileSync(
    `${out}/results.json`,
    JSON.stringify(
      {
        result: "PASS",
        testMode:process.env.MORE_TEST_PARITY_ONLY?"alternate-states-only":"full",
        environment: base,
        viewports: [390, 320, 360, 412, 768, 1280],
        browser: "Browser plugin not available; repository Playwright used",
        writes: writes.map((row) => ({
          path: row.path,
          operationId: row.body.operationId,
        })),
        errors,
        unauthenticated,
        screenshots: out,
        captures,
        observedExpectedNetworkFailures,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS More browser: navigation/connection thresholds; details/save-cancel/lost-response replay; inline version review and ambiguous aliases; non-mutating godown switching/zero; movement filters; production sources; separate-output journey; permissions/retry; responsive overflow.",
  );
})()
  .catch(async (error) => {
    if (browser) {
      for (const context of browser.contexts())
        for (const page of context.pages()) {
          await page.screenshot({ path: out + "/failure.png" }).catch(() => {});
          console.error(
            (await page.locator("body").innerText()).slice(0, 5000),
          );
        }
    }
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
