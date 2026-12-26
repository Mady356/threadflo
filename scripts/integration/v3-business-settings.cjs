/** Real owner, isolated workspace, persisted defaults and GST disclosure states. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { expect } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [config, output] = process.argv.slice(2);
  assert(config && output);
  await fs.mkdir(output, { recursive: true });
  const { branch, browser, context } = await openLocalOwner(config, "Settings");
  try {
    const profileUrl = base + "/api/workspace/business-details";
    async function body(response) {
      const result = await response.json();
      assert(response.ok(), result.error || "HTTP " + response.status());
      return result;
    }
    const read = async () =>
      (await body(await context.request.get(profileUrl + "?entity=" + branch)))
        .profile;
    const locationsUrl = base + "/api/workspace/locations";
    const initial = await body(
      await context.request.get(locationsUrl + "?entity=" + branch),
    );
    const location = initial.locations.find(
      (x) => !["external_party", "transit"].includes(x.location_type),
    );
    assert(location);
    await body(
      await context.request.patch(locationsUrl, {
        data: {
          id: location.id,
          entity: branch,
          name: "Main Godown",
          note: "",
          revision: location.detail_revision,
        },
      }),
    );
    const north = randomUUID();
    await body(
      await context.request.post(locationsUrl, {
        data: { id: north, entity: branch, name: "North Store", note: "" },
      }),
    );
    const initialProfile = await read();
    const seeded = await body(
      await context.request.post(profileUrl, {
        data: {
          entity: branch,
          revision: initialProfile.revision,
          operationId: randomUUID(),
          profile: {
            ...initialProfile,
            businessName: "Example Studio",
            legalName: "",
            defaultGodown: location.id,
            gstStatus: "Not set",
            gstin: "",
            state: "",
            address: "",
          },
        },
      }),
    );
    const page = await context.newPage(),
      errors = [],
      captures = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const combo = (name) => page.getByRole("combobox", { name, exact: true });
    const option = (name) =>
      page.getByRole("listbox").getByRole("option", { name, exact: true });
    const legal = page.getByRole("button", { name: /^Legal & tax details/ });
    const screen = page.locator(".more-screen");
    async function go(route = "/more/settings/business") {
      await page.goto(base + route, { waitUntil: "domcontentloaded" });
    }
    async function capture(suffix, landmark) {
      await expect(landmark).toBeVisible();
      await page.evaluate(async () => {
        if (document.activeElement?.matches("input,textarea"))
          document.activeElement.blur();
        await document.fonts.ready;
        await Promise.all(Array.from(document.images).map(image => image.decode()));
        if (document.documentElement.scrollWidth > innerWidth)
          throw Error("Settings overflows the viewport");
      });
      assert.deepEqual(errors, []);
      const node = "2965:" + suffix,
        file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: path.join(output, file),
        animations: "disabled",
      });
      captures.push({ node, file, route: new URL(page.url()).pathname });
      await fs.writeFile(
        path.join(output, "captures.json"),
        JSON.stringify(captures, null, 2),
      );
      console.log("Captured " + node);
    }
    const changeGst = async (name) => {
      await combo("GST status").click();
      await option(name).click();
    };
    async function save(expected) {
      await button("Save changes").click();
      await expect(button("Edit")).toBeVisible();
      const profile = await read();
      for (const [key, value] of Object.entries(expected))
        assert.equal(profile[key], value);
      return profile;
    }
    if (process.argv[4] === "codes") {
      await require("./v3-code-settings.cjs").verifyCodeSettings({
        config,
        branch,
        base,
        page,
        context,
        body,
        button,
        combo,
        option,
        capture,
      });
      assert.equal(captures.length, 13);
      return;
    }
    await go("/more/settings");
    await capture(
      "38559",
      screen.getByRole("link", { name: /^Codes & names/ }),
    );
    await screen.getByRole("link", { name: /^Business details/ }).click();
    await capture("38567", screen.getByText("Example Studio", { exact: true }));
    await legal.click();
    await capture(
      "38645",
      screen.getByText("Billing address", { exact: true }),
    );
    await legal.click();
    await button("Edit").click();
    await capture("38577", page.getByLabel("Business name", { exact: true }));
    await combo("Default godown").click();
    await capture("38590", option("North Store"));
    await option("North Store").click();
    await capture("38606", combo("Default godown"));
    assert.equal((await read()).defaultGodown, location.id);
    // Simulate losing the acknowledgement after the server has committed.
    await page.route(
      "**/api/workspace/business-details",
      async (route) => {
        const response = await route.fetch();
        assert(response.ok());
        await route.abort("failed");
      },
      { times: 1 },
    );
    await button("Save changes").click();
    await expect(button("Check / retry original save")).toBeVisible();
    await button("Check / retry original save").click();
    await expect(button("Edit")).toBeVisible();
    assert.equal((await read()).revision, seeded.profile.revision + 1);
    // Reopen the saved view to test persistence separately from its transient acknowledgement.
    await go();
    await capture("38619", screen.getByText("North Store", { exact: true }));
    await legal.click();
    await capture(
      "38750",
      screen.getByText("Billing address", { exact: true }),
    );
    await button("Edit").click();
    await capture("38780", page.getByLabel("Legal business name"));
    await legal.click();
    await combo("Default godown").click();
    await capture("38629", option("North Store"));
    await option("Main Godown").click();
    await save({ defaultGodown: location.id });
    await go();
    await legal.click();
    await button("Edit").click();
    await capture("38660", combo("GST status"));
    await combo("GST status").click();
    await capture("38677", option("Not set"));
    await option("Registered").click();
    await page.getByLabel(/^GSTIN/).fill("08ABCDE1234F1Z5");
    await capture("38698", page.getByLabel(/^GSTIN/));
    await changeGst("Unregistered");
    await capture("38716", combo("GST status"));
    await button("Cancel").click();
    assert.equal((await read()).gstStatus, "Not set");
    await button("Edit").click();
    await changeGst("Registered");
    await page.getByLabel(/^GSTIN/).fill("08ABCDE1234F1Z5");
    await save({ gstStatus: "Registered", gstin: "08ABCDE1234F1Z5" });
    await go();
    await capture("38797", legal);
    await legal.click();
    await capture(
      "38733",
      screen.getByText("08ABCDE1234F1Z5", { exact: true }),
    );
    await button("Edit").click();
    await legal.click();
    await capture("38860", button("Save changes"));
    await legal.click();
    await combo("GST status").click();
    await capture("38817", option("Registered"));
    await option("Unregistered").click();
    await save({ gstStatus: "Unregistered", gstin: "" });
    await go();
    await capture("38807", legal);
    await legal.click();
    await capture("38765", screen.getByText("Unregistered", { exact: true }));
    await button("Edit").click();
    await legal.click();
    await capture("38873", button("Save changes"));
    await legal.click();
    await combo("GST status").click();
    await capture("38839", option("Unregistered"));
    assert.deepEqual(errors, []);
    assert.equal(captures.length, 22);
    console.log(
      "PASS 22 authenticated Settings and Business details screens. Verified location persistence, lost-response replay, cancellation, and Registered and Unregistered transitions.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
