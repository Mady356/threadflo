const assert = require("node:assert/strict");
const { mkdir, mkdtemp } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
(async () => {
  const out =
    process.env.BRIDGE_SCREENSHOT_DIR ||
    (await mkdtemp(path.join(os.tmpdir(), "zoho-workflow-")));
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1040, height: 680 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => assert.ok(r.url().startsWith("file:")));
    await page.addInitScript(() => {
      const s = {
        grant: "local-fixture-grant",
        connectionId: "connection",
        organizationId: "",
        organizations: [
          { id: "104", name: "Loom Studio Test Books", currency: "INR" },
          { id: "103", name: "Loom & Weft Test Books", currency: "INR" },
        ],
        organization: "",
        region: "https://www.zohoapis.in",
        currency: "INR",
        entity: "store",
        confirmed: false,
        enabled: false,
        reviewed: false,
        revision: "1",
      };
      const data = {
        accounts: [
          { id: "21", name: "Sales", type: "income", detail: "Income" },
          { id: "22", name: "Retail sales", type: "income", detail: "Income" },
          {
            id: "23",
            name: "Material purchases",
            type: "expense",
            detail: "Expense",
          },
          { id: "24", name: "Cash drawer", type: "cash", detail: "Cash" },
        ],
        taxes: [{ id: "25", name: "IGST 5%", type: "igst", rate: 5 }],
        taxgroups: [],
        suppliers: [
          {
            id: "31",
            name: "Eastern Yarn Company",
            detail: "Kolkata · GSTIN ending 1Z5",
          },
          {
            id: "32",
            name: "Eastern Textile Trading",
            detail: "Surat · GSTIN ending 2Z8",
          },
        ],
        customers: [],
        items: [
          { id: "41", name: "Linen Kurta", code: "LN-42" },
          { id: "42", name: "Cotton Suits", code: "CT-10" },
        ],
        local_supplier: [{ id: "local-supplier", name: "Eastern Yarn" }],
        local_customer: [],
        local_item: [{ id: "local-item", name: "Linen Kurta", code: "LN-42" }],
        links: [],
        mappings: [],
      };
      const rows = [
        {
          id: "job-1",
          reference: "SI-782",
          kind: "sale",
          status: "completed",
          created: "2026-11-22T10:05:00Z",
        },
        {
          id: "job-2",
          reference: "SR-41",
          kind: "sales_return",
          status: "blocked",
          needsMappingReview: true,
          error: "Account mapping requires review",
          created: "2026-11-22T10:01:00Z",
        },
        {
          id: "job-3",
          reference: "PI-18",
          kind: "purchase",
          status: "uncertain",
          error: "Original response unconfirmed",
          created: "2026-11-21T13:00:00Z",
        },
      ];
      window.zohoCalls = [];
      window.failNextRead = false;
      let release;
      window.holdRead = () => {
        window.waitForRead = new Promise((resolve) => {
          release = resolve;
        });
      };
      window.releaseRead = () => {
        release?.();
        window.waitForRead = null;
      };
      window.threadfloBridge = {
        status: async () => ({
          paired: true,
          online: true,
          version: "0.5.0",
          desktopVersion: "0.5.0",
          deviceId: "device",
          printers: [],
        }),
        workspace: async () => ({
          connections: [],
          printers: [],
          jobs: [],
          zoho: {
            label: "Connected",
            configured: true,
            company: s.organization,
            sync: s.enabled
              ? "Active for configured store"
              : "Setup incomplete",
          },
        }),
        zohoReview: async (op, json) => {
          const p = JSON.parse(json);
          if (op === "session") return { ...s };
          if (p.grant !== s.grant || p.revision !== s.revision)
            throw Error("Stale accounting review.");
          window.zohoCalls.push({ op, ...p });
          if (op === "page") {
            if (window.waitForRead) await window.waitForRead;
            if (window.failNextRead) {
              window.failNextRead = false;
              throw Error("The local test provider is unavailable.");
            }
            const all = data[p.resource];
            if (!all) throw Error("Unexpected resource.");
            return {
              rows: all.slice(p.page * 2, p.page * 2 + 2),
              next: (p.page + 1) * 2 < all.length ? p.page + 1 : null,
            };
          }
          if (op === "activity") return { rows, next: null };
          if (p.confirm !== true) throw Error("Missing confirmation");
          switch (op) {
            case "select":
              if (!s.organizations.some((o) => o.id === p.organization))
                throw Error("Wrong books");
              s.organizationId = p.organization;
              s.organization = s.organizations.find(
                (o) => o.id === p.organization,
              ).name;
              s.confirmed = true;
              break;
            case "mapping":
              data.mappings.push({
                id: p.key,
                name: "",
                type: p.kind,
                remoteId: p.remoteId,
              });
              s.enabled = false;
              s.reviewed = false;
              break;
            case "link":
              data.links.push({
                id: p.localId,
                type: p.kind,
                remoteId: p.remoteId,
                name: "",
              });
              s.enabled = false;
              s.reviewed = false;
              break;
            case "configure":
              if (p.enabled && !s.reviewed) throw Error("Approval missing");
              s.enabled = p.enabled;
              s.reviewed = true;
              if (
                p.enabled &&
                rows.some((j) => j.needsMappingReview) &&
                window.zohoCalls.filter(
                  (c) => c.op === "configure" && c.enabled,
                ).length > 1
              )
                rows[1].needsMappingReview = false;
              break;
            case "retry": {
              const j = rows.find((j) => j.id === p.jobId);
              if (!j) throw Error("Unknown job");
              j.status = "pending";
              return { ...s };
            }
            default:
              throw Error("Unexpected operation");
          }
          s.revision = String(Number(s.revision) + 1);
          return { ...s };
        },
      };
    });
    await page.goto(
      pathToFileURL(path.resolve(__dirname, "../dist/index.html")).href,
    );
    const button = (name) => page.getByRole("button", { name });
    const heading = (name) => page.getByRole("heading", { name, exact: true });
    async function shot(id, title) {
      await heading(title).waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      await page.screenshot({
        path: path.join(out, "zoho-native-2973-" + id + ".png"),
      });
    }
    await button("ERP Connections").click();
    await button(/^Zoho Books/).click();
    await button(/^Loom Studio/).click();
    await button(/^Loom & Weft/).click();
    assert.equal(
      await button(/^Loom Studio/).getAttribute("aria-pressed"),
      "false",
    );
    await shot("98655", "Select organization");
    await button("Continue").click();
    await page.evaluate(() => window.holdRead());
    await button(/^Account mapping/).click();
    await shot("99479", "Preparing accounting setup");
    await button("Cancel").click();
    await page.evaluate(() => window.releaseRead());
    await heading("Zoho Books").waitFor();
    await page.evaluate(() => {
      window.failNextRead = true;
    });
    await button(/^Account mapping/).click();
    await shot("99581", "Could not read accounting setup");
    await button("Try again").click();
    await shot("99298", "Review accounting setup");
    assert.equal(await button("Review & continue").isDisabled(), true);
    await button(/^Sales account/).click();
    await page.getByLabel("Search accounts").fill("Sales");
    await shot("99327", "Choose sales account");
    assert.equal(await button("Confirm selection").isDisabled(), true);
    await button(/^Retail sales/).click();
    await button("Confirm selection").click();
    await button(/^Supplier · Eastern Yarn/).click();
    await page.getByLabel("Search vendors").fill("Eastern");
    await shot("99553", "Choose supplier");
    await button(/^Eastern Yarn Company/).click();
    await button("Confirm selection").click();
    await shot("99499", "All required matches found");
    await button("Review & continue").click();
    await shot("99523", "Review all mappings");
    await button(/^Items/).click();
    await page.getByLabel("Search items").fill("LN");
    await shot("99603", "Items");
    await button("Done").click();
    const before = await page.evaluate(() => window.zohoCalls);
    assert.ok(
      before.some(
        (c) => c.op === "page" && c.resource === "accounts" && c.page === 1,
      ),
    );
    assert.ok(
      !before.some((c) =>
        ["mapping", "link", "configure", "retry"].includes(c.op),
      ),
    );
    await button("Approve mappings").click();
    await shot("99351", "Review synchronization");
    assert.equal(
      await page.evaluate(() =>
        window.zohoCalls.some(
          (c) => c.op === "configure" && c.enabled === true,
        ),
      ),
      false,
    );
    await button("Enable sync").click();
    await button(/^Sync activity/).click();
    await shot("99407", "Sync activity");
    await button(/^Sales return/).click();
    await shot("99431", "Review sync issue");
    assert.equal(await button("Retry sync").isDisabled(), true);
    await button("Review mapping").click();
    await button("Review & continue").click();
    await button("Approve mappings").click();
    await button(/^Sync activity/).click();
    await button(/^Sales return/).click();
    await button("Retry sync").click();
    await button(/^Purchase · PI-18/).click();
    await button("Recheck original transaction").click();
    const calls = await page.evaluate(() => window.zohoCalls);
    assert.deepEqual(
      calls.filter((c) => c.op === "retry").map((c) => c.jobId),
      ["job-2", "job-3"],
    );
    assert.ok(
      calls.some(
        (c) =>
          c.op === "link" &&
          c.localId === "local-supplier" &&
          c.remoteId === "31",
      ),
    );
    assert.ok(
      calls.some(
        (c) =>
          c.op === "link" && c.localId === "local-item" && c.remoteId === "41",
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS all twelve native Zoho workflow states through normal ERP navigation, cancellation, read failure, pagination, deferred writes, approval and original transaction rechecks:",
      out,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
