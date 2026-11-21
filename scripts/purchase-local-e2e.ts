/** Full-stack acceptance: actual browser → authenticated APIs → local Supabase
 * Auth/Postgres/private Storage → response UI. No request interception/mocks. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { purchaseAdjustment } from "../lib/threadflo/purchase-adjustment";
import { purchaseReturnValue } from "../lib/threadflo/purchase-return-basis";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import { productLabelV1 } from "../lib/bridge/labels";

const expect=baseExpect.configure({timeout:30000});
let acceptanceStage = "local setup";
async function main() {
  const cli = process.env.SUPABASE_LOCAL_CLI;
  assert(cli, "Set the installed local CLI entry point");
  const status = JSON.parse(
    execFileSync(process.execPath, [cli, "status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  assert.equal(new URL(status.DB_URL).hostname, "127.0.0.1");
  assert.equal(new URL(status.DB_URL).port, "55422");
  assert.equal(status.API_URL, "http://127.0.0.1:55421");
  const base = "http://127.0.0.1:3195",
    output = "docs/implementation/evidence/purchase/runtime";
  await mkdir(output, { recursive: true });
  const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    }),
    db = new Client({ connectionString: status.DB_URL });
  await db.connect();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      }),
      page = await ctx.newPage(),
      errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Refuse unrelated networks without substituting any local API response.
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      return ["127.0.0.1", "localhost"].includes(u.hostname) ||
        ["data:", "blob:"].includes(u.protocol)
        ? route.continue()
        : route.abort("blockedbyclient");
    });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    acceptanceStage = "fresh browser login";
    await page.goto(`${base}/login`);
    // Optimized SSR paints the form before its client handlers are ready. Do
    // not type into that static markup and lose the values during hydration.
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await expect(page.locator('input[autocomplete="current-password"]')).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Email", exact: true })
      .fill("owner@purchase.threadflo.test");
    await page
      .getByLabel("Password", { exact: false })
      .first()
      .fill("LocalPurchaseReview-2026!");
    const dismiss = page.getByRole("button", {
      name: "Dismiss install prompt",
    });
    if (await dismiss.isVisible()) await dismiss.click();
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    const json = async (response: any) => {
      const body = await response.json();
      assert(response.ok(), `${response.status()} ${JSON.stringify(body)}`);
      return body;
    };
    const get = (path: string) => ctx.request.get(base + path).then(json),
      post = (path: string, data: any) =>
        ctx.request.post(base + path, { data }).then(json);
    const me = await get("/api/auth/me"),
      boot = await get("/api/workspace/bootstrap"),
      entity = boot.activeEntityId || boot.entities[0].id,
      main = boot.locations.find((l: any) => l.company_entity_id === entity).id;
    const user = me.user;
    assert(user?.id && user.businessId, "Actual authenticated owner");
    assert.equal(user.businessName, "Local Purchase Review · Fictional");
    const supplier = (
      await db.query(
        "select id from external_parties where business_group_id=$1 and name='Example Textiles · Fictional'",
        [user.businessId],
      )
    ).rows[0].id;
    const article = `E2E-${randomUUID().slice(0, 8)}`;
    function doc(
      colour: string,
      qty: number,
      received: number,
    ): VoucherDocument {
      return {
        id: randomUUID(),
        form: "pe",
        h: {
          item_identity_version: 3,
          purchase_receiving_version: 1,
          company_entity_id: entity,
          godown: main,
          party: supplier,
          supplier_name: "Example Textiles · Fictional",
          purchase_supplier_state: "matched",
          bill_no: `LOCAL-E2E-${randomUUID().slice(0, 8)}`,
          date: "2026-11-20",
          purchase_manual_entry: true,
          physical_receipt_confirmed: true,
          tax_treatment: "cgst_sgst",
          reverse: false,
        },
        lines: [
          {
            id: randomUUID(),
            pid: "",
            name: "Local acceptance kurta",
            code: "",
            supplierCode: article,
            category: "kurta",
            qty,
            receivedQty: received,
            unit: "pcs",
            rate: 100,
            gst: 5,
            hsn: "6206",
            receiptPartitions: JSON.stringify([
              {
                id: "variant",
                colour,
                size: "M",
                quantity: received,
                location: main,
              },
            ]),
          },
        ],
        conf: {},
        history: [],
      };
    }
    async function save(d: VoucherDocument) {
      return json(
        await ctx.request.put(base + "/api/visual-decomposition/draft", {
          data: {
            key: `threadflo:draft:v1:${user.businessId}:${user.id}:${entity}:pe:${d.id}`,
            businessId: user.businessId,
            savedAt: Date.now(),
            doc: d,
          },
        }),
      );
    }
    acceptanceStage = "saved draft restoration";
    const first = doc("Blue", 5, 2);
    first.lines[0].fabric = "Cotton";
    first.lines[0].work = "Hand block print";
    first.h.physical_receipt_confirmed = false;
    await save(first);
    await page.goto(`${base}/purchase/purchase-entry?draft=${first.id}`);
    await expect(
      page.getByRole("button", { name: "Edit Local acceptance kurta" }),
    ).toBeVisible();
    await page.screenshot({ path: `${output}/local-review-390.png` });
    await page.getByRole("button", { name: /^Received items/ }).click();
    await expect(
      page.getByRole("heading", { name: "Received items", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${output}/local-received-partial-390.png` });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .getByRole("button", { name: "Review purchase entry", exact: true })
      .click();
    await page.screenshot({ path: `${output}/local-preview-390.png` });
    acceptanceStage = "preview and initial confirmation";
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/purchase-invoices/share-post") &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Confirm purchase", exact: true })
      .click();
    const actual = await response,
      record = await json(actual),
      originalRequest = actual.request().postDataJSON();
    await expect(
      page.getByRole("heading", { name: "Purchase recorded" }),
    ).toBeVisible();
    await page.screenshot({ path: `${output}/local-recorded-390.png` });
    acceptanceStage = "receipt, return and financial data invariants";
    const purchase = record.purchaseId;
    assert(purchase);
    assert.equal(
      Number(
        (
          await db.query("select total from purchase_entries where id=$1", [
            purchase,
          ])
        ).rows[0].total,
      ),
      525,
      "Full invoice liability, only two physical pieces accepted",
    );
    const pieces = async (id: string) =>
      (
        await db.query(
          "select id,barcode,cost_price,status,quantity,metadata from inventory_units where metadata->>'purchaseId'=$1 order by id",
          [id],
        )
      ).rows;
    const initial = await pieces(purchase);
    assert.equal(initial.length, 2);
    assert(
      initial.every(
        (row) =>
          row.metadata.pieceColour === "Blue" && row.metadata.pieceSize === "M",
      ),
    );
    assert.equal(
      (await post("/api/purchase-invoices/share-post", originalRequest))
        .purchaseId,
      purchase,
    );
    assert.equal(
      (await pieces(purchase)).length,
      2,
      "Actual HTTP replay produces no extra pieces",
    );
    const receive = {
      purchaseId: purchase,
      eventId: randomUUID(),
      revision: 0,
      lines: [
        {
          id: first.lines[0].id,
          receivedQty: 5,
          partitions: [
            {
              id: "variant",
              colour: "Blue",
              size: "M",
              quantity: 5,
              location: main,
            },
          ],
        },
      ],
    };
    const completed = await post("/api/purchase-invoices/receiving", receive);
    assert.equal(completed.purchaseId, purchase);
    assert.deepEqual(
      await post("/api/purchase-invoices/receiving", receive),
      completed,
    );
    const five = await pieces(purchase);
    assert.equal(five.length, 5);
    assert.deepEqual(
      five.filter((row) => initial.some((p) => p.id === row.id)),
      initial,
      "Earlier pieces/costs/metadata remain unchanged",
    );
    assert.equal(
      (
        await db.query(
          "select count(*) from accounting_transactions where related_entity_type='purchase_entry' and related_entity_id=$1",
          [purchase],
        )
      ).rows[0].count,
      "1",
      "Later receiving never posts another invoice accounting entry",
    );
    const second = doc("Red", 3, 3);
    second.lines[0].name = "Same supplier design in Red";
    second.lines[0].fabric = "Do not overwrite the existing master";
    await save(second);
    const other = await post("/api/purchase-invoices/share-post", {
      document: second,
    });
    assert.equal(
      other.document.lines[0].pid,
      record.document.lines[0].pid,
      "Repeat article combines the item despite different displayed description/colour",
    );
    assert.equal((await pieces(other.purchaseId)).length, 3);
    assert.deepEqual(
      (
        await get(
          `/api/purchase-invoices/masters?kind=item-colours&entity=${entity}&product=${record.document.lines[0].pid}`,
        )
      ).colours,
      ["Blue", "Red"],
    );
    assert.equal(
      (
        await db.query(
          "select metadata#>>'{purchase_attributes,fabric}' fabric from products where id=$1",
          [record.document.lines[0].pid],
        )
      ).rows[0].fabric,
      "Cotton",
      "New-item attributes persist, while later purchases do not overwrite the Item Master",
    );
    async function giveBack(quantity: number) {
      const plan = await get(`/api/purchase-invoices/reversal?id=${purchase}`),
        item = plan.items.find(
          (r: any) => r.colour === "Blue" && r.size === "M",
        ),
        value = purchaseReturnValue(item.basis, item.returned, quantity),
        body = {
          id: randomUUID(),
          purchaseId: purchase,
          date: "2026-11-20",
          reason: "Fictional acceptance return",
          basisVersion: plan.financialVersion,
          lines: [
            {
              sourceLine: item.sourceLine,
              productId: item.productId,
              location: main,
              colour: item.colour,
              size: item.size,
              quantity,
              credit: value.total,
              operationId: randomUUID(),
            },
          ],
        };
      const result = await post("/api/purchase-invoices/return-batch", body);
      assert.deepEqual(
        await post("/api/purchase-invoices/return-batch", body),
        result,
      );
      return { body, result, value };
    }
    const returned = await giveBack(2);
    assert.equal(returned.value.total, 210);
    const source = await get(
      `/api/purchase-invoices/adjustments?purchase=${purchase}`,
    );
    assert(source.hasReturns);
    const change = purchaseAdjustment(
      source.document,
      source.total,
      source.adjustments,
      `line:${first.lines[0].id}`,
      80,
      source.financialState,
    );
    assert.equal(change.total, -63);
    assert.equal(change.lineDeltas[0].quantity, 3);
    const correction = {
        id: randomUUID(),
        purchaseId: purchase,
        revision: source.adjustments.length,
        target: change.target,
        value: 80,
        date: "2026-11-20",
        reason: "Fictional kept-unit acceptance",
        reviewedTotal: change.total,
        basisVersion: source.financialState.version,
      },
      stockBefore = await pieces(purchase);
    await post("/api/purchase-invoices/adjustments", correction);
    await post("/api/purchase-invoices/adjustments", correction);
    assert.deepEqual(
      await pieces(purchase),
      stockBefore,
      "Actual HTTP amount-only correction does not move stock",
    );
    assert.equal(
      (await giveBack(1)).value.total,
      84,
      "Later return uses corrected source price and GST",
    );
    // Real label API and queue. The fictional device has no agent/token or physical
    // printer, so nothing can be sent outside this isolated local business.
    const labelDevice = randomUUID(),
      labelPrinter = randomUUID(),
      template = productLabelV1("50x30");
    await db.query(
      "insert into bridge_devices(id,business_id,location_id,name,os,secret_hash)values($1,$2,$3,'Fictional offline acceptance device','macos',$4)",
      [labelDevice, user.businessId, main, randomUUID()],
    );
    await db.query(
      "insert into printers(id,business_id,location_id,device_id,system_name,display_name,purpose,language,status)values($1,$2,$3,$4,$5,'Fictional offline label queue','labels','tspl','offline')",
      [
        labelPrinter,
        user.businessId,
        main,
        labelDevice,
        `LOCAL-NOT-A-PRINTER-${randomUUID()}`,
      ],
    );
    await db.query(
      "insert into label_templates(business_id,name,kind,width_mm,height_mm,gap_mm,elements)values($1,'Fictional acceptance label','product',$2,$3,$4,$5)",
      [
        user.businessId,
        template.widthMm,
        template.heightMm,
        template.gapMm,
        JSON.stringify(template.elements),
      ],
    );
    const allPieces = await pieces(purchase),
      labelBatches = await Promise.all(
        [0, 1].map((revision) =>
          get(
            `/api/retail/purchase-labels?purchase=${purchase}&receiptRevision=${revision}`,
          ),
        ),
      );
    assert.deepEqual(
      labelBatches
        .flatMap((batch) => batch.units.map((row: any) => row.id))
        .sort(),
      allPieces
        .filter(
          (row) =>
            row.status === "in_stock" &&
            Number(row.quantity) > 0 &&
            !row.metadata.condition &&
            !row.metadata.reservation &&
            row.barcode === `UF-${row.id}`,
        )
        .map((row) => row.id)
        .sort(),
      "Returned/consumed pieces are not offered as new labels",
    );
    const batchIndex = labelBatches.findIndex((batch) => batch.units.length),
      labels = labelBatches[batchIndex];
    assert(labels.units.length > 0);
    const printIntent = {
      purchaseId: purchase,
      receiptRevision: batchIndex,
      requestId: randomUUID(),
      unitIds: labels.units.map((row: any) => row.id),
      printerId: labelPrinter,
      confirm: true,
      productLabelPaper:'100x50',
      expectedLayout: productLabelV1('100x50'),
    };
    const narrow=await ctx.request.post(base+'/api/retail/purchase-labels',{data:{...printIntent,productLabelPaper:'50x30',expectedLayout:productLabelV1('50x30')}});assert.equal(narrow.status(),400);assert.equal((await narrow.json()).code,'label_identity_too_wide');
    const wrongLayout = await ctx.request.post(
      base + "/api/retail/purchase-labels",
      {
        data: {
          ...printIntent,
          expectedLayout: { ...printIntent.expectedLayout, heightMm: 49 },
        },
      },
    );
    assert.equal(wrongLayout.status(), 409);
    assert.equal((await wrongLayout.json()).code, "label_layout_changed");
    assert.equal(
      (
        await db.query("select count(*) from print_jobs where entity_id=$1", [
          purchase,
        ])
      ).rows[0].count,
      "0",
    );
    const queued = await post("/api/retail/purchase-labels", printIntent),
      replayed = await post("/api/retail/purchase-labels", printIntent);
    assert.equal(queued.job.id, replayed.job.id);
    assert.equal(queued.job.status, "queued");
    assert.equal(queued.job.quantity, labels.units.length);
    assert(
      queued.job.payload.every(
        (row: any) =>
          row.copies === 1 &&
          labels.units.some((unit: any) => unit.barcode === row.fields.barcode),
      ),
    );
    assert.equal(
      (
        await db.query("select count(*) from print_jobs where entity_id=$1", [
          purchase,
        ])
      ).rows[0].count,
      "1",
      "HTTP print replay does not queue a second job",
    );
    assert.deepEqual(
      await pieces(purchase),
      allPieces,
      "Label queue does not move stock",
    );
    const account = (
      await db.query(
        "select party_account_read($1,$1,$2,$3,$4,'supplier',0) r",
        [user.businessId, entity, user.id, supplier],
      )
    ).rows[0].r;
    assert(
      account.entries.some((r: any) => r.kind === "purchase_amount_adjustment"),
    );
    const sums = (
      await db.query(
        "select (select coalesce(sum(r.total_amount),0) from purchase_returns r join purchase_entries p on p.id=r.purchase_entry_id where p.business_group_id=$1 and p.supplier_id=$2 and r.status='posted') returns,(select coalesce(sum(a.total_delta),0) from purchase_amount_adjustments a join purchase_entries p on p.id=a.purchase_id where p.business_group_id=$1 and p.supplier_id=$2) adjustments",
        [user.businessId, supplier],
      )
    ).rows[0];
    assert.equal(Number(account.summary.returnCredit), Number(sums.returns));
    assert.equal(
      Number(account.summary.adjustments),
      Number(sums.adjustments),
      "Supplier account keeps original return credits and stock-free corrections separate",
    );
    // Real private Storage bytes and credit-link replay; this is evidence only,
    // never another supplier credit or a refund/settlement.
    const fileId = randomUUID(),
      file = await readFile(`${output}/purchase-entry-D01.pdf`),
      upload = {
        purchaseId: purchase,
        batchId: returned.body.id,
        id: fileId,
        file: {
          name: "fictional-supplier-credit.pdf",
          mimeType: "application/pdf",
          buffer: file,
        },
      };
    await json(
      await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: upload,
      }),
    );
    await json(
      await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: upload,
      }),
    );
    const downloaded = await ctx.request.get(
      `${base}/api/purchase-invoices/credit-file?purchase=${purchase}&id=${fileId}`,
    );
    assert(downloaded.ok());
    assert.equal(downloaded.headers()["cache-control"], "private, no-store");
    assert.deepEqual(await downloaded.body(), file);
    const accounting = (
      await db.query(
        "select * from accounting_transactions where related_entity_id=$1 or related_entity_id in(select id from purchase_returns where purchase_entry_id=$1) order by id",
        [purchase],
      )
    ).rows;
    const credit = {
      id: randomUUID(),
      purchaseId: purchase,
      batchId: returned.body.id,
      reference: `FICTIONAL-CN-${randomUUID().slice(0, 8)}`,
      amount: 210,
      date: "2026-11-20",
      attachmentId: fileId,
    };
    await post("/api/purchase-invoices/supplier-credit", credit);
    await post("/api/purchase-invoices/supplier-credit", credit);
    assert.deepEqual(
      (
        await db.query(
          "select * from accounting_transactions where related_entity_id=$1 or related_entity_id in(select id from purchase_returns where purchase_entry_id=$1) order by id",
          [purchase],
        )
      ).rows,
      accounting,
    );
    const anonymous = await browser.newContext();
    const denied = await anonymous.request.get(
      `${base}/api/purchase-invoices/credit-file?purchase=${purchase}&id=${fileId}`,
    );
    assert(
      [401, 307].includes(denied.status()) ||
        new URL(denied.url()).pathname === "/login",
    );
    await anonymous.close();
    assert.equal(
      (
        await ctx.request.post(base + "/api/purchase-invoices/adjustments", {
          data: correction,
          headers: { origin: "https://foreign.example" },
        })
      ).status(),
      403,
    );
    const stale = await ctx.request.post(
      base + "/api/purchase-invoices/adjustments",
      { data: { ...correction, id: randomUUID() } },
    );
    assert.equal(stale.status(), 409);
    const viewerEmail = `viewer-${randomUUID()}@purchase.threadflo.test`,
      created = await admin.auth.admin.createUser({
        email: viewerEmail,
        password: "LocalViewerAcceptance-2026!",
        email_confirm: true,
      });
    assert.ifError(created.error);
    const viewer = created.data.user!;
    const membership = await admin
      .from("user_profiles")
      .insert({
        user_id: viewer.id,
        business_id: user.businessId,
        full_name: "Local read-only acceptance",
        role: "viewer",
      });
    assert.ifError(membership.error);
    const publicClient = createClient(status.API_URL, status.ANON_KEY, {
        auth: { persistSession: false },
      }),
      session = await publicClient.auth.signInWithPassword({
        email: viewerEmail,
        password: "LocalViewerAcceptance-2026!",
      });
    assert.ifError(session.error);
    const forbidden = await ctx.request.get(
      `${base}/api/purchase-invoices/adjustments?purchase=${purchase}`,
      {
        headers: {
          authorization: `Bearer ${session.data.session!.access_token}`,
        },
      },
    );
    assert.equal(
      forbidden.status(),
      403,
      "Read-only staff cannot inspect financial correction internals",
    );
    acceptanceStage = "More history and recorded correction navigation";
    await page.goto(`${base}/more/purchases`);await expect(page.getByRole('heading',{name:'Purchase records',exact:true})).toBeVisible();await page.getByRole('textbox',{name:'Search supplier or invoice'}).fill(String(first.h.bill_no));
    await page.getByRole('button',{name:new RegExp(String(first.h.bill_no))}).click();await page.waitForURL(url=>url.pathname===`/r/${purchase}`);await expect(page.getByRole('heading',{name:'Purchase recorded',exact:true})).toBeVisible();await page.screenshot({path:`${output}/local-reopened-record-390.png`});
    await page.goto(
      `${base}/purchase/purchase-returns?purchase=${purchase}&mode=correction&event=${correction.id}`,
    );
    await expect(
      page.getByRole("heading", { name: "Amount correction recorded" }),
    ).toBeVisible();
    await page.screenshot({
      path: `${output}/local-correction-recorded-390.png`,
    });
    for (const width of [320, 360, 430, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    assert.deepEqual(errors, []);
    await writeFile(
      ".threadflo-local/purchase-e2e.json",
      JSON.stringify(
        {
          purchase,
          other: other.purchaseId,
          returnId: returned.body.id,
          correction: correction.id,
          checks:
            "real Auth, database, Storage, receipt/replay/variants/returns/kept-unit correction/credit/role/CSRF/responsive",
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS real local full stack: login, saved draft, preview/confirm, partial stock + full liability, receiving replay, supplier/article grouping across colours, source return + replay, kept-unit correction + later corrected return, immutable stock, private Storage round-trip + separate credit evidence, role/CSRF/stale guards and responsive actual UI.",
    );
  } finally {
    await browser.close();
    await db.end();
  }
}
void main().catch((error) => {
  // Playwright request diagnostics include auth cookies; never print that log.
  console.error(`${acceptanceStage}: ${error instanceof Error?error.message.split('\n')[0]:'Local Purchase acceptance failed'}`);
  process.exitCode = 1;
});
