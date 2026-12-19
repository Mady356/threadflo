/** Approved-charge payment only, against a new fictional organization in the isolated V3 database. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect } = require("@playwright/test");
const { blankJob } = require("tsx/cjs/api").require(
  "../../lib/production/workspace.ts",
  __filename,
);
const { base, openLocalOwner, assertLocalTestBackend } = require("./v3-local-owner.cjs");

async function main() {
  const [configFile, out, variant] = process.argv.slice(2);
  const legacy = variant === "--prior-payment";
  assert(!variant || legacy, "Expected --prior-payment or no variant");
  const cfg = JSON.parse(await fs.readFile(configFile));
  assertLocalTestBackend(cfg);
  const { branch, browser, context } = await openLocalOwner(
    configFile,
    "WorkerPayments",
    "Workshop Studio",
  );
  const db = new Client({ connectionString: cfg.DB_URL });
  try {
    await db.connect();
    const { user } = await (
      await context.request.get(base + "/api/auth/me")
    ).json();
    const {
      rows: [location],
    } = await db.query(
      "select id from inventory_locations where business_group_id=$1 and company_entity_id=$2 order by id limit 1",
      [user.businessId, branch],
    );
    assert(location);
    const worker = randomUUID(),
      original = randomUUID(),
      other = randomUUID(),
      now = new Date().toISOString();
    await db.query(
      "insert into external_parties(id,name,party_type,metadata,business_group_id,supplier_code) values($1,'Ramesh','karigar',$2,$3,'KAR-021')",
      [worker, { workTypes: ["Embroidery"] }, user.businessId],
    );
    for (const [id, rate, approved, reference] of [
      [original, 1200, 1200, "JI-501"],
      [other, 900, 0, "JI-502"],
    ]) {
      const job = {
        ...blankJob(id, branch, now),
        source: location.id,
        worker,
        process: "Embroidery",
        reference,
        status: "completed",
        completedAt: now,
        revision: 1,
        rate: {
          status: "agreed",
          basis: "fixed",
          due: "approval",
          rate,
          approved,
          version: 1,
        },
        outputs: [
          {
            id: randomUUID(),
            productId: "",
            name: "Cotton kurta",
            code: "",
            unit: "pcs",
            quantity: 1,
            returned: 1,
            accepted: 1,
            lost: 0,
          },
        ],
      };
      await db.query(
        "insert into production_jobs(id,business_group_id,company_entity_id,stage,assigned_party_id,status,created_by,completed_at,workspace,workspace_revision) values($1,$2,$3,'karigar',$4,'completed',$5,$6,$7,1)",
        [id, user.businessId, branch, worker, user.id, now, job],
      );
    }
    const api = base + "/api/production/workspace";
    const post = (command) =>
      context.request.post(api, { data: { entity: branch, command } });
    const advanceCommand = {
      id: worker,
      revision: 0,
      action: "worker_advance",
      operationId: randomUUID(),
      payload: {
        amount: "500",
        method: "Cash",
        date: now.slice(0, 10),
        reference: "Advance paid to worker",
      },
    };
    if (legacy) {
      const first = await post({
        ...advanceCommand,
        id: original,
        revision: 1,
        action: "payment",
      });
      assert(first.ok(), await first.text());
    }
    await fs.mkdir(out, { recursive: true });
    const page = await context.newPage(),
      errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const account = base + "/more/parties/" + worker + "?view=charges";
    const captures = [];
    const shot = async (node) => {
      const route = new URL(page.url());
      captures.push({ node, route: route.pathname + route.search });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter((i) => i.getBoundingClientRect().width)
            .map((i) => i.decode().catch(() => {})),
        );
      });
      await page.screenshot({
        path: path.join(out, node.replace(":", "-") + ".png"),
        animations: "disabled",
      });
    };
    let advanceId;
    if (!legacy) {
      await page.goto(account);
      const actions = page.getByRole("button", {
        name: "Activity",
        exact: true,
      });
      await actions.click();
      await page.getByRole("button", { name: /Worker advances/ }).click();
      await page.getByLabel("Advance paid").fill("500");
      await page
        .getByLabel("Reference", { exact: true })
        .fill("Advance paid to worker");
      await page.getByRole("button", { name: "Review advance" }).click();
      const advancePost = page.waitForRequest(
        (r) => r.url() === api && r.method() === "POST",
      );
      await page.getByRole("button", { name: "Confirm paid advance" }).click();
      const paidAdvance = (await advancePost).postDataJSON().command;
      advanceId = paidAdvance.operationId;
      await expect(page.locator(".more-worker-balance")).toContainText(
        "₹1,200",
      );
      const deny = await db.query(
        "insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3) returning id",
        [
          user.id,
          branch,
          { view: true, record_external_worker_payment_later: false },
        ],
      );
      try {
        const denied = await post({
          ...paidAdvance,
          operationId: randomUUID(),
        });
        assert.equal(denied.status(), 403, await denied.text());
      } finally {
        await db.query("delete from entity_access where id=$1", [
          deny.rows[0].id,
        ]);
      }
      const replay = await post(paidAdvance);
      assert(replay.ok(), await replay.text());
      assert.equal((await replay.json()).operationId, advanceId);
      const conflict = await post({
        ...paidAdvance,
        payload: { ...paidAdvance.payload, amount: "501" },
      });
      assert.equal(conflict.status(), 409);
      const allocation = {
        action: "allocate_worker_advance",
        revision: 1,
        id: original,
        operationId: randomUUID(),
        payload: { amount: "501", advanceId, worker },
      };
      const overdrawn = await post(allocation);
      assert.equal(overdrawn.status(), 409, await overdrawn.text());
      const unapproved = await post({
        ...allocation,
        id: other,
        operationId: randomUUID(),
        payload: { amount: "100", advanceId, worker },
      });
      assert([400, 409].includes(unapproved.status()), await unapproved.text());
      const outsider = randomUUID();
      await db.query(
        "insert into external_parties(id,name,party_type,business_group_id) values($1,'Separate worker','karigar',$2)",
        [outsider, user.businessId],
      );
      const otherAdvance = await post({
        ...paidAdvance,
        id: outsider,
        operationId: randomUUID(),
      });
      assert(otherAdvance.ok(), await otherAdvance.text());
      const wrongSource = await post({
        ...allocation,
        operationId: randomUUID(),
        payload: {
          amount: "100",
          advanceId: (await otherAdvance.json()).operationId,
          worker,
        },
      });
      assert.equal(wrongSource.status(), 409, await wrongSource.text());
      // Re-read the account after restoring permission. Its previous snapshot
      // may have arrived while the denial above was deliberately active.
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Record payment", exact: true }),
      ).toBeEnabled();
      await actions.click();
      await page.getByRole("button", { name: /Worker advances/ }).click();
      await page.getByLabel("Approved job").selectOption(original);
      await page.getByLabel("Amount to apply").fill("501");
      await expect(
        page.getByRole("button", { name: "Review advance" }),
      ).toBeDisabled();
      await page.getByLabel("Amount to apply").fill("500");
      await page.getByRole("button", { name: "Review advance" }).click();
      const allocationPost = page.waitForRequest(
        (r) => r.url() === api && r.method() === "POST",
      );
      await page.getByRole("button", { name: "Confirm allocation" }).click();
      const applied = (await allocationPost).postDataJSON().command;
      await expect(page.locator(".more-worker-balance")).toContainText("₹700");
      assert((await post(applied)).ok());
      assert.equal(
        (
          await post({
            ...applied,
            payload: { ...applied.payload, amount: "400" },
          })
        ).status(),
        409,
      );
      const exhausted = await post({
        ...applied,
        revision: 2,
        operationId: randomUUID(),
        payload: { ...applied.payload, amount: "1" },
      });
      assert.equal(exhausted.status(), 409, await exhausted.text());
      const stored = await db.query(
        "select a.amount issued,l.amount applied,l.job_id from production_worker_advances a join production_worker_advance_allocations l on l.advance_id=a.id where a.id=$1",
        [advanceId],
      );
      assert.equal(stored.rows.length, 1);
      assert.equal(stored.rows[0].job_id, original);
      assert.equal(Number(stored.rows[0].issued), 500);
      assert.equal(Number(stored.rows[0].applied), 500);
      // Ordinary writes must retain both the approved allocation and issued instructions.
      for (const patch of [
        { advanceApplied: 501 },
        { instructions: "Fixture amendment" },
      ]) {
        await db.query("begin");
        try {
          await assert.rejects(
            db.query(
              "update production_jobs set workspace=workspace || $2::jsonb || jsonb_build_object('revision',workspace_revision+1),workspace_revision=workspace_revision+1 where id=$1",
              [original, patch],
            ),
            (error) =>
              ["PT409", "40001"].includes(error.code) &&
              /issued_instructions_locked/.test(error.message),
          );
        } finally {
          await db.query("rollback");
        }
      }
    }
    const accountStarted = performance.now();
    await page.goto(account);
    await expect(
      page.getByRole("button", { name: "Record payment", exact: true }),
    ).toBeVisible({ timeout: 45000 });
    await expect(page.locator(".more-worker-balance")).toContainText("₹700");
    console.log("worker_account_ready_ms", Math.round(performance.now() - accountStarted));
    await expect(
      page.getByText("Pending approval", { exact: true }),
    ).toBeVisible();
    const completedLink = page.getByRole("link", {
      name: /Completed work.*JI-501/,
    });
    if (legacy) {
      await expect(
        page.getByRole("button", { name: /Recorded payment.*Cash/ }),
      ).toBeVisible();
      await expect(
        page.getByText("Advance applied", { exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(completedLink).toBeVisible();
      await expect(
        page.getByText("Advance applied", { exact: true }).locator(".."),
      ).toContainText("−₹500");
      assert.equal(
        new URL(
          await completedLink.getAttribute("href"),
          base,
        ).searchParams.get("job"),
        original,
      );
    }
    await shot("2967:38602");
    await page
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    const task = page.getByRole("dialog");
    await task.getByRole("textbox", { name: "Amount paid", exact: true }).fill("701");
    await expect(
      task.getByRole("button", { name: "Review payment" }),
    ).toBeDisabled();
    await task.getByRole("textbox", { name: "Amount paid", exact: true }).fill("700");
    await task.getByRole("button", { name: /Payment method/ }).click();
    await task
      .getByLabel("Payment method", { exact: true })
      .selectOption("UPI");
    await task.getByRole("button", { name: "Done" }).click();
    await expect(
      task
        .getByText(
          legacy ? "Payments already recorded" : "Advance already applied",
          { exact: true },
        )
        .locator(".."),
    ).toContainText("₹500");
    await expect(
      task.getByRole("button", { name: "Review payment" }),
    ).toBeEnabled();
    await task.getByRole("heading", { name: "Record payment" }).click();
    await shot("2967:38652");
    await task.getByRole("button", { name: "Review payment" }).click();
    await expect(task).toContainText("UPI");
    await expect(
      task
        .getByText(legacy ? "Payments already recorded" : "Advance applied", {
          exact: true,
        })
        .locator(".."),
    ).toContainText("₹500");
    await shot("2967:38697");
    let posts = 0;
    await page.route("**/api/production/workspace", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts++;
      const response = await route.fetch();
      assert.equal(response.status(), 200, await response.text());
      await route.fulfill({
        status: 503,
        json: { error: "Fixture acknowledgement lost" },
      });
    });
    await task.getByRole("button", { name: "Confirm payment" }).click();
    await task.getByRole("button", { name: "Check original payment" }).click();
    await expect(
      task.getByRole("heading", { name: "Payment receipt" }),
    ).toBeVisible();
    await expect(task.locator("article")).toContainText("Payment · UPI₹700");
    if (!legacy) {
      await expect(task.locator("article")).toContainText(
        "Advance applied₹500",
      );
      await expect(task.locator("article")).toContainText(
        "Pending approval · ₹900",
      );
    }
    await shot("2967:38740");
    await page.evaluate(() =>
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (payload) => {
          window.receiptShare = payload;
        },
      }),
    );
    await task.getByRole("button", { name: "Share receipt" }).click();
    const shared = await page.evaluate(() => window.receiptShare);
    assert.equal(shared.title, "Job worker payment");
    assert.match(shared.text, /UPI/);
    assert.match(shared.text, /₹700/);
    assert.match(shared.text, /JI-501/);
    await task.getByRole("button", { name: "Done" }).click();
    await expect(page.locator(".more-worker-balance")).toContainText("₹0");
    await expect(
      page.getByRole("button", { name: /Recorded payment.*UPI/ }),
    ).toBeVisible();
    await shot("2967:38779");
    await page.goto(account);
    await page.getByRole("button", { name: /Recorded payment.*UPI/ }).click();
    await page
      .getByRole("dialog")
      .locator(".worker-receipt-details summary")
      .click();
    await expect(page.getByRole("dialog").locator("article")).toContainText(
      "JI-501",
    );
    const ledger = await db.query(
      "select amount,gst_fields->>'method' method,related_entity_type kind from accounting_transactions where related_entity_id=$1 or (related_entity_type='production_worker_advance' and related_entity_id=$2) order by amount",
      [original, worker],
    );
    assert.deepEqual(
      ledger.rows.map((row) => [Number(row.amount), row.method, row.kind]),
      [
        [500, "Cash", legacy ? "production_job" : "production_worker_advance"],
        [700, "UPI", "production_job"],
      ],
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select workspace->>'paid' as paid from production_jobs where id=$1",
            [other],
          )
        ).rows[0].paid,
      ),
      0,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) as n from inventory_movements where business_group_id=$1",
            [user.businessId],
          )
        ).rows[0].n,
      ),
      0,
    );
    assert.equal(posts, 1);
    const balances = (
      await db.query(
        "select workspace->>'paid' paid,workspace->>'advanceApplied' applied from production_jobs where id=$1",
        [original],
      )
    ).rows[0];
    assert.equal(Number(balances.paid), legacy ? 1200 : 700);
    assert.equal(Number(balances.applied), legacy ? 0 : 500);
    const privilege = (
      await db.query(
        "select has_table_privilege('authenticated','production_worker_advances','INSERT') write, has_function_privilege('authenticated','production_record_worker_advance(uuid,uuid,uuid,uuid,uuid,uuid,text,numeric,date,text,text)','EXECUTE') rpc",
      )
    ).rows[0];
    assert.deepEqual(privilege, { write: false, rpc: false });
    await fs.writeFile(
      path.join(out, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    assert.deepEqual(errors, []);
    console.log(
      `PASS 5 authenticated worker states using ${legacy ? "a prior payment" : "a paid and allocated worker advance"}. ₹700 paid once after a lost response, original receipt reopened from fresh URL, ₹900 unapproved excluded, zero stock movements.`,
    );
  } catch (error) {
    const current = context.pages().at(-1);
    if (current)
      await current
        .screenshot({ path: path.join(out, "failure.png") })
        .catch(() => {});
    throw error;
  } finally {
    await browser.close();
    await db.end();
  }
}
main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
