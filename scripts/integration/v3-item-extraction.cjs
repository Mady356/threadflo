/** Exercise a real saved decomposition, private image and Item Master through local Supabase. */
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("sharp");
const { chromium, expect } = require("@playwright/test");
const { createServerClient } = require("@supabase/ssr");
const { createClient } = require("@supabase/supabase-js");

const [statusFile, identitiesFile, output] = process.argv.slice(2);
const base = process.env.V3_AUTHENTICATED_BASE || "http://127.0.0.1:3218";
assert(["http://127.0.0.1:3218", "http://127.0.0.1:3224"].includes(base));
const itemOperation = "61a86000-0000-4000-8000-000000000001";
const photoOperation = "61a86000-0000-4000-8000-000000000002";
const variantOperation = "61a86000-0000-4000-8000-000000000003";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function result(response) {
  if (response.error) throw Error(response.error.message);
  return response.data;
}

async function main() {
  assert(
    statusFile && identitiesFile && output,
    "Supply the isolated status, identities and output directory",
  );
  const status = JSON.parse(await fs.readFile(statusFile));
  const { ownerA: owner } = JSON.parse(await fs.readFile(identitiesFile));
  assert.equal(status.API_URL, "http://127.0.0.1:55721");
  const db = new URL(status.DB_URL);
  assert.equal(db.host, "127.0.0.1:55722");
  assert.equal(db.pathname, "/postgres");
  assert.match(owner.email, /@combined\.threadflo\.test$/);
  const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  const tenant = result(
    await admin
      .from("business_groups")
      .select("id,name")
      .eq("id", owner.business)
      .single(),
  );
  assert.equal(tenant.name, "Fictional Atelier A");
  const bytes = await fs.readFile(
    "public/visual-decomposition/kurta_front.png",
  );
  const saved = JSON.parse(
    await fs.readFile("public/visual-decomposition/kurta_front.json"),
  );
  assert.equal(digest(bytes), saved.image.sha256);
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const client = createServerClient(status.API_URL, status.ANON_KEY, {
      cookies: {
        getAll: async () =>
          (await context.cookies(base)).map(({ name, value }) => ({
            name,
            value,
          })),
        setAll: async (rows) =>
          context.addCookies(
            rows.map(({ name, value }) => ({ name, value, url: base })),
          ),
      },
    });
    assert.equal(
      result(
        await client.auth.signInWithPassword({
          email: owner.email,
          password: owner.password,
        }),
      ).user.id,
      owner.id,
    );
    const me = await context.request.get(base + "/api/auth/me");
    assert.equal((await me.json()).user.businessId, owner.business);
    async function post(route, data) {
      const res = await context.request.post(base + route, {
        headers: { origin: base },
        data,
        timeout: 90000,
      });
      const body = await res.json();
      if (!res.ok())
        throw Error(
          route +
            " " +
            res.status() +
            " " +
            String(body.error || "Request failed"),
        );
      return body;
    }
    const item = await post("/api/item-master", {
      action: "create",
      entity: owner.branch,
      operationId: itemOperation,
      title: "Cotton kurta · extraction fixture",
      code: "V3-KURTA-EXTRACT",
      category: "Kurta",
      unit: "pcs",
      colour: "Olive",
    });
    assert.match(item.id, /^[0-9a-f-]{36}$/i);
    const variant = await post("/api/item-master", {
      action: "create",
      entity: owner.branch,
      operationId: variantOperation,
      title: "Cotton kurta · Olive M",
      code: "V3-KURTA-OL-M",
      category: "Kurta",
      unit: "pcs",
      colour: "Olive",
      size: "M",
      parent: item.id,
    });
    async function attachPhoto(product, operation, original, mime) {
      const previous = result(
        await admin
          .from("product_photo_finalizations")
          .select("asset_id,profile_id,run_id")
          .eq("business_id", owner.business)
          .eq("actor_id", owner.id)
          .eq("operation_id", operation)
          .maybeSingle(),
      );
      if (previous) return previous;
      const upload = await post("/api/capture/assets", {
        entity: owner.branch,
        mode: "product",
        targetType: "product",
        targetId: product,
        lineId: "main",
        size: original.length,
        mime,
        method: "upload",
      });
      result(
        await client.storage
          .from(upload.bucket)
          .uploadToSignedUrl(upload.path, upload.token, original, {
            contentType: mime,
            upsert: false,
          }),
      );
      assert.equal(
        (await post("/api/capture/assets/" + upload.id, {})).metadata.original
          .sha256,
        digest(original),
      );
      const attached = await post(
        "/api/capture/assets/" + upload.id + "/finalize",
        { operationId: operation, role: "overview", makeMain: true },
      );
      assert.equal(attached.status, "attached");
      return {
        asset_id: upload.id,
        profile_id: attached.profileId,
        run_id: attached.runId,
      };
    }
    const attachment = await attachPhoto(
      item.id,
      photoOperation,
      bytes,
      "image/png",
    );
    const { asset_id: asset, profile_id: profile, run_id: run } = attachment;
    const optionalQuery = new URLSearchParams({product:item.id,profile,asset,view:"preview",optional:"1"});
    const optional = await context.request.get(base+"/api/internal/product-analysis?"+optionalQuery);
    assert.equal(optional.status(),200);
    assert.equal((await optional.json()).assetId,asset);
    const job = result(
      await admin
        .from("visual_pipeline_runs")
        .select("id,business_id,status,job_input")
        .eq("business_id", owner.business)
        .eq("capture_run_id", run)
        .single(),
    );
    assert.equal(job.job_input.profileId, profile);
    assert.deepEqual(job.job_input.assetIds, [asset]);
    if (job.status === "queued") {
      // Restore the repository's archived measurement through the worker's own
      // lease/publish API. This verifies storage and rendering independently of inference.
      const claimed = result(
        await admin.rpc("claim_garment_job", {
          p_worker: "v3-archived-kurta-fixture",
          p_lease_seconds: 60,
          p_id: job.id,
        }),
      );
      assert.equal(claimed.id, job.id);
      assert.equal(
        result(
          await admin.rpc("publish_garment_job", {
            p_id: job.id,
            p_token: claimed.claim_token,
            p_key: claimed.job_key,
            p_op: "v3-archived-kurta-output",
            p_status: "needs_review",
            p_stages: [],
            p_output: { views: { [asset]: saved } },
            p_error: null,
            p_profile_revision: null,
            p_profile_document: null,
          }),
        ),
        true,
      );
    }
    const route =
      "/api/internal/product-analysis?" +
      new URLSearchParams({
        product: item.id,
        profile,
        asset,
        view: "preview",
      });
    const previewResp = await context.request.get(base + route);
    assert.equal(
      previewResp.status(),
      200,
      "Owner can read this exact saved extraction",
    );
    const body = await previewResp.json();
    assert.equal(body.assetId, asset);
    assert.equal(body.profileId, profile);
    assert.equal(body.runId, run);
    const imageResponse = await context.request.get(base + body.imageUrl);
    assert.equal(
      imageResponse.status(),
      200,
      "The bound upright source must load in a real browser session",
    );
    assert.match(imageResponse.headers()["content-type"], /^image\//);
    const raw = await context.request.get(
      base + "/api/capture/assets/" + asset,
    );
    assert.equal(digest(await raw.body()), saved.image.sha256);
    // A phone photo without a pre-generated derivative must use upright pixel coordinates.
    const turned = await sharp(bytes)
      .resize({ width: 120 })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const rotated = await attachPhoto(
      variant.id,
      "61a86000-0000-4000-8000-000000000004",
      turned,
      "image/jpeg",
    );
    const rotatedUrl =
      base +
      "/api/products/" +
      variant.id +
      "/passport/photo/" +
      rotated.asset_id +
      "?profile=" +
      rotated.profile_id +
      "&view=oriented_source";
    const rotatedSource = await context.request.get(rotatedUrl);
    assert.equal(
      rotatedSource.status(),
      200,
      "A rotated private photo can be rendered upright",
    );
    const corrected = await rotatedSource.body();
    const upright = await sharp(corrected).metadata(),
      encoded = await sharp(turned).metadata();
    assert.equal(upright.width, encoded.height);
    assert.equal(upright.height, encoded.width);
    assert([1, undefined].includes(upright.orientation));
    const untouched = await context.request.get(
      base + "/api/capture/assets/" + rotated.asset_id,
    );
    assert.equal(
      digest(await untouched.body()),
      digest(turned),
      "Original phone photo must be preserved",
    );
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    await page.goto(base + "/more/products/" + item.id, {
      waitUntil: "domcontentloaded",
      timeout: 90000,
    });
    const extracted = page.getByRole("complementary", {
      name: "Visual extraction",
    });
    await expect(extracted).toBeVisible({ timeout: 60000 });
    assert.deepEqual(body.preview.swatches, ["#39482b", "#78794d", "#ac8e63"]);
    const swatches = await extracted
      .locator(".more-extraction-swatches > span")
      .evaluateAll((nodes) => nodes.map((el) => el.getAttribute("aria-label")));
    assert.deepEqual(swatches, body.preview.swatches);
    for (const crop of body.preview.crops) {
      const svg = extracted.getByRole("img", {
        name: new RegExp(crop.label, "i"),
      });
      const { x, y, width, height } = crop.box;
      await expect(svg).toHaveAttribute(
        "viewBox",
        [x, y, width, height].join(" "),
      );
      await expect(svg.locator("image")).toHaveAttribute("href", body.imageUrl);
    }
    assert.deepEqual(body.preview.crops, [
      { label: "Motif", box: { x: 180, y: 414, width: 36, height: 43 } },
      { label: "Border", box: { x: 153, y: 413, width: 236, height: 15 } },
    ]);
    await page.evaluate(async (url) => {
      const im = new Image();
      im.src = url;
      await im.decode();
      await document.fonts.ready;
    }, body.imageUrl);
    const photo = await page.getByRole("button", { name: "View original photo" }).boundingBox();
    const rail = await extracted.boundingBox();
    const title = await page.locator(".more-item-title").boundingBox();
    assert.equal(photo.height, 208);
    assert.equal(rail.height, 208);
    assert(title.y >= Math.max(photo.y + photo.height, rail.y + rail.height) + 8);
    const actual = await page.screenshot({ animations: "disabled" });
    await fs.writeFile(path.join(output, "2965-34205.png"), actual);
    await fs.writeFile(
      path.join(output, "result.json"),
      JSON.stringify(
        {
          result: "PASS",
          node: "2965:34205",
          route: "/more/products/" + item.id,
          fixture: "Repository kurta image and archived decomposition",
          sourceSha256: saved.image.sha256,
          captureSha256: digest(actual),
          preview: body.preview,
          rotatedSourceVerified: true,
          privateOriginalVerified: true,
          authenticatedOwner: true,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS authenticated Item Master showed the saved colour swatches, motif and border from the exact private source.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(String(e.message).split("Call log:")[0]);
  process.exitCode = 1;
});
