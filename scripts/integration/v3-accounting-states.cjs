// Called only after openLocalOwner verifies both loopback endpoints and creates a new fictional tenant.
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { expect } = require("@playwright/test");
async function prepare({ db, page, base, group, actor, branch, capture }) {
  const connection = randomUUID(),
    device = randomUUID(),
    company = "Example Studio";
  const scope = JSON.stringify([
    "tally",
    "bridge_local_http",
    device,
    "127.0.0.1",
    9000,
    company,
    connection,
  ]);
  const config = {
    company,
    companyGuid: connection,
    host: "127.0.0.1",
    port: 9000,
  };
  const node = (id) => page.locator(`[data-figma-node="${id}"]`);
  await page.goto(base + "/more/integrations/tally-status");
  await expect(
    node("2965:34027").getByText("Not connected", { exact: true }),
  ).toBeVisible();
  await capture("2965:34027");
  // No agent has this device's token. Transport outcomes below are local fixture facts.
  await db.query(
    "insert into bridge_devices(id,business_id,name,secret_hash,last_seen_at,paired_by) values($1,$2,'Example Studio Windows',$3,now(),$4)",
    [device, group, randomBytes(32).toString("hex"), actor],
  );
  await db.query(
    "insert into erp_connections(id,business_id,provider,display_name,is_primary,status,connection_mode,device_id,config) values($1,$2,'tally','TallyPrime',true,'connected','bridge_local_http',$3,$4)",
    [connection, group, device, config],
  );
  await db.query(
    "insert into bridge_automation(connection_id,business_id,company_entity_id,connection_scope,enabled,approved_by) values($1,$2,$3,$4,true,$5)",
    [connection, group, branch, scope, actor],
  );
  await page.goto(base + "/more/integrations");
  const directory = node("2965:33920");
  const tally = directory.getByRole("link", {
    name: /TallyPrime.*Example Studio.*Connected/,
  });
  await expect(tally).toBeVisible();
  await capture("2965:33920");
  await tally.click();
  const detail = node("2965:33941");
  await expect(detail.getByText("Automatic", { exact: true })).toBeVisible();
  await capture("2965:33941");
  await detail.getByRole("link", { name: /Check accounting status/ }).click();
  await expect(page).toHaveURL(/\/sales\/history\?issued=1&from=more/);
  await db.query(
    "update bridge_devices set last_seen_at=now()-interval '1 hour' where id=$1 and business_id=$2",
    [device, group],
  );
  await page.goto(base + "/more/integrations/" + connection);
  const offline = node("2965:33989");
  await expect(offline.getByText("Unavailable", { exact: true })).toBeVisible();
  await capture("2965:33989");
  await db.query(
    "update bridge_devices set last_seen_at=now() where id=$1 and business_id=$2",
    [device, group],
  );
  await offline
    .getByRole("button", { name: "Check again", exact: true })
    .click();
  await expect(detail.getByText("Automatic", { exact: true })).toBeVisible();

  return async (visit) => {
    const invoice = (
      await db.query(
        "select invoice_number from sale_entries where sales_visit_id=$1 and company_entity_id=$2",
        [visit, branch],
      )
    ).rows[0].invoice_number;
    const outbox = (
      await db.query(
        "select id,status from bridge_sale_outbox where visit_id=$1 and business_id=$2 and connection_id=$3 and connection_scope=$4",
        [visit, group, connection, scope],
      )
    ).rows;
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].status, "pending");
    await page.goto(base + "/sales?visit=" + visit);
    await page.getByText("Invoice actions", { exact: true }).click();
    await page
      .locator("summary")
      .filter({ hasText: /^Accounting ·/ })
      .click();
    await page
      .getByRole("link", { name: "Check invoice accounting status" })
      .click();
    const queued = node("2965:34043"),
      checking = node("2965:34072"),
      synced = node("2965:34096");
    await expect(queued.getByText("Queued", { exact: true })).toBeVisible();
    await expect(queued.locator("header")).toContainText(invoice);
    await capture("2965:34043");
    const write = randomUUID(),
      lookup = randomUUID();
    const job = (id, operation, direction, status, type, source) =>
      db.query(
        "insert into sync_jobs(id,business_id,connection_id,connection_scope,device_id,category,operation,direction,title,status,entity_type,entity_id) values($1,$2,$3,$4,$5,'erp',$6,$7,'Fictional accounting evidence',$8,$9,$10)",
        [
          id,
          group,
          connection,
          scope,
          device,
          operation,
          direction,
          status,
          type,
          source,
        ],
      );
    await job(write, "create_sale", "push", "failed", "automatic_sale", visit);
    await db.query(
      "update bridge_sale_outbox set sync_job_id=$1,status='queued' where id=$2 and business_id=$3",
      [write, outbox[0].id, group],
    );
    await job(
      lookup,
      "get_sale",
      "check",
      "queued",
      "tally_reconciliation",
      write,
    );
    await queued
      .getByRole("button", { name: "Check status", exact: true })
      .click();
    await expect(
      checking.getByText("Waiting for confirmation", { exact: true }),
    ).toBeVisible();
    await capture("2965:34072");
    await db.query(
      "update sync_jobs set status='completed',completed_at=now() where business_id=$1 and connection_id=$2 and id=any($3::uuid[])",
      [group, connection, [write, lookup]],
    );
    await checking
      .getByRole("button", { name: "Check again", exact: true })
      .click();
    await expect(
      synced.getByText("Acknowledged by TallyPrime", { exact: true }),
    ).toBeVisible();
    await capture("2965:34096");
    await synced.getByRole("link", { name: /View original record/ }).click();
    await expect(page).toHaveURL(base + "/sales?visit=" + visit);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sync_jobs where business_id=$1",
          [group],
        )
      ).rows[0].n,
      2,
    );
    console.log(
      "PASS seven signed-in More accounting states. Real invoice confirmation created one scoped outbox entry. Status reads created no jobs. The two fixture jobs represent reconciliation and acknowledgement without external transport.",
    );
  };
}
module.exports = { prepare };
