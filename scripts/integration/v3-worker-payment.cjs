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
const { base, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [configFile, out] = process.argv.slice(2);
  const cfg = JSON.parse(await fs.readFile(configFile));
  assert.equal(cfg.API_URL, "http://127.0.0.1:55721");
  assert.equal(new URL(cfg.DB_URL).host, "127.0.0.1:55722");
  const { branch, browser, context } = await openLocalOwner(
    configFile,
    "WorkerPayments",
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
    const first = await context.request.post(api, {
      data: {
        entity: branch,
        command: {
          id: original,
          revision: 1,
          action: "payment",
          operationId: randomUUID(),
          payload: {
            amount: "500",
            method: "Cash",
            date: now.slice(0, 10),
            reference: "First recorded payment",
          },
        },
      },
    });
    assert(first.ok(), await first.text());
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
    await page.goto(account);
    await expect(
      page.getByRole("button", { name: "Record payment", exact: true }),
    ).toBeVisible({ timeout: 45000 });
    await expect(page.locator(".more-worker-balance")).toContainText("₹700");
    await expect(
      page.getByText("Pending approval", { exact: true }),
    ).toBeVisible();
    const completedLink = page.getByRole("link", {
      name: /Completed work.*JI-501/,
    });
    await expect(completedLink).toBeVisible();
    assert.equal(
      new URL(await completedLink.getAttribute("href"), base).searchParams.get(
        "job",
      ),
      original,
    );
    await shot("2967:38602");
    await page
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    const task = page.getByRole("dialog");
    await task.getByLabel("Amount paid", { exact: true }).fill("701");
    await expect(
      task.getByRole("button", { name: "Review payment" }),
    ).toBeDisabled();
    await task.getByLabel("Amount paid", { exact: true }).fill("700");
    await task
      .getByLabel("Payment method", { exact: true })
      .selectOption("UPI");
    await expect(
      task.getByRole("button", { name: "Review payment" }),
    ).toBeEnabled();
    await task.getByRole("heading", { name: "Record payment" }).click();
    await shot("2967:38652");
    await task.getByRole("button", { name: "Review payment" }).click();
    await expect(task).toContainText("UPI");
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
    await page.reload();
    await page.getByRole("button", { name: /Recorded payment.*UPI/ }).click();
    await expect(page.getByRole("dialog").locator("article")).toContainText(
      "JI-501",
    );
    const ledger = await db.query(
      "select amount,gst_fields->>'method' method from accounting_transactions where related_entity_id=$1 order by amount",
      [original],
    );
    assert.deepEqual(
      ledger.rows.map((row) => [Number(row.amount), row.method]),
      [
        [500, "Cash"],
        [700, "UPI"],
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
    await fs.writeFile(
      path.join(out, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS 5 authenticated worker states, ₹700 paid once after a lost response, original receipt reopened, ₹900 unapproved excluded, zero stock movements.",
    );
  } finally {
    await browser.close();
    await db.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
