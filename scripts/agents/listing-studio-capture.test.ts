import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import sharp from "sharp";
import {
  checkColourTruth,
  deltaE2000,
  describePhoto,
  groupCatalogue,
  proposeDetailCrops,
  rawImage,
  renderDetailCrops,
  runListingStudio,
  type BulkPhoto,
  type ListingSnapshot,
  type SwatchShot,
} from "@/lib/intelligence/listing-studio";
import {
  linearToSrgb,
  srgbToLinear,
  type Rgb,
} from "@/lib/intelligence/listing-studio/colour-science";
import {
  DINO_MODEL,
  DINO_VERSION,
} from "@/lib/visual-decomposition/pretrained";
import {
  blank,
  boxMask,
  fill,
  png,
  productShot,
  sareeHero,
  shapePhoto,
  swatchShot,
  type ShapeKind,
} from "./listing-studio-capture-images";

const json = (f: string) =>
  JSON.parse(readFileSync(`fixtures/agents/listing-studio/${f}`, "utf8"));

describe("listing studio: colour truth", () => {
  const fx = json("colour-truth.json");
  const fabric = fx.fabric as Rgb;
  const shot = swatchShot({ fabric, ...fx.daylight });
  const swatch: SwatchShot = {
    id: "sw-01",
    image: shot.img,
    referenceBox: shot.referenceBox,
    swatchBox: shot.swatchBox,
    reference: "white",
  };
  const shifted = (g: Rgb) =>
    fabric.map((c, i) => linearToSrgb(srgbToLinear(c) * g[i])) as Rgb;

  it("CIEDE2000 matches the Sharma et al. reference pair", () => {
    assert.equal(
      Math.round(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485]) * 1e4) /
        1e4,
      2.0425,
    );
    assert.equal(
      Math.round(deltaE2000([50, 2.5, 0], [73, 25, -18]) * 1e4) / 1e4,
      27.1492,
    );
  });

  for (const c of fx.cases)
    it(`neutralises the swatch by the card: ${c.name}`, () => {
      const p = productShot(shifted(c.photoLinearGains));
      const before = Buffer.from(p.img.data);
      const r = checkColourTruth({
        photo: { id: "ph-01", image: p.img, mask: p.mask },
        swatch,
      });
      assert.equal(r.status, "checked");
      assert.equal(r.verdict, c.verdict);
      for (const d of c.directions)
        assert.ok(r.directions.includes(d), r.plain);
      assert.equal(r.recoloured, false);
      assert.equal(r.productPixelsPreserved, true);
      assert.deepEqual(r.authorizedActions, []);
      assert.ok(
        Buffer.from(p.img.data).equals(before),
        "photo pixels untouched",
      );
    });

  it("a strong daylight cast on the swatch does not read as a mismatch", () => {
    const warm = swatchShot({ fabric, gains: [1.15, 1, 0.7], exposure: 0.6 });
    const r = checkColourTruth({
      photo: {
        id: "ph-01",
        image: productShot(fabric).img,
        mask: productShot(fabric).mask,
      },
      swatch: { ...swatch, image: warm.img },
    });
    assert.equal(r.verdict, "matches");
    assert.ok(r.measured.referenceCastChroma! > 5);
  });

  it("grey card works with its own reflectance", () => {
    const grey = swatchShot({ fabric, ...fx.daylight, cardReflectance: 0.18 });
    const r = checkColourTruth({
      photo: {
        id: "ph-01",
        image: productShot(fabric).img,
        mask: productShot(fabric).mask,
      },
      swatch: { ...swatch, image: grey.img, reference: "grey" },
    });
    assert.equal(r.verdict, "matches");
  });

  it("uses a centre region without a mask", () => {
    const r = checkColourTruth({
      photo: { id: "ph-01", image: productShot(fabric).img },
      swatch,
    });
    assert.equal(r.measured.photoRegion, "centre");
    assert.equal(r.verdict, "matches");
  });

  it("abstains without a swatch, without a card, on a clipped or non-uniform card and on a small mask", () => {
    const p = productShot(fabric);
    const photo = { id: "ph-01", image: p.img, mask: p.mask };
    assert.deepEqual(checkColourTruth({ photo, swatch: null }).abstain, [
      "no_swatch_photo",
    ]);
    assert.deepEqual(
      checkColourTruth({ photo, swatch: { ...swatch, referenceBox: null } })
        .abstain,
      ["no_reference_card"],
    );
    const bright = swatchShot({ fabric, ...fx.daylight, exposure: 1.3 });
    assert.ok(
      checkColourTruth({
        photo,
        swatch: { ...swatch, image: bright.img },
      }).abstain.includes("reference_clipped"),
    );
    const straddle = { left: 150, top: 100, width: 160, height: 200 };
    assert.ok(
      checkColourTruth({
        photo,
        swatch: { ...swatch, referenceBox: straddle },
      }).abstain.includes("reference_not_uniform"),
    );
    const tiny = boxMask(p.img.width, p.img.height, {
      left: 200,
      top: 200,
      width: 20,
      height: 20,
    });
    const r = checkColourTruth({ photo: { ...photo, mask: tiny }, swatch });
    assert.deepEqual(r.abstain, ["mask_too_small"]);
    assert.equal(r.status, "abstained");
    assert.equal(r.deltaE2000, null);
    assert.equal(r.swatchLab, null);
  });

  it("fingerprint is stable; revision changes with the result", () => {
    const p = productShot(fabric);
    const a = checkColourTruth({
      photo: { id: "ph-01", image: p.img, mask: p.mask },
      swatch,
    });
    const b = checkColourTruth({
      photo: { id: "ph-01", image: p.img, mask: p.mask },
      swatch,
    });
    const q = productShot(shifted([1.5, 1, 1]));
    const c = checkColourTruth({
      photo: { id: "ph-01", image: q.img, mask: q.mask },
      swatch,
    });
    assert.equal(a.revision, b.revision);
    assert.equal(a.fingerprint, c.fingerprint);
    assert.notEqual(a.revision, c.revision);
  });

  it("decodes local bytes to RGB", async () => {
    const img = await rawImage(await png(productShot(fabric).img));
    assert.equal(img.data.length, img.width * img.height * 3);
  });
});

describe("listing studio: detail crops", () => {
  const fx = json("detail-crops.json");
  const hero = sareeHero({ size: fx.size, motif: fx.motif });

  it("proposes a border crop that fills the missing angle, and a motif candidate", () => {
    const r = proposeDetailCrops({
      photoId: "hero-01",
      image: hero.img,
      kind: "saree",
      mask: hero.mask,
      missingAngles: fx.missingAngles,
    });
    assert.equal(r.status, "proposed");
    const border = r.crops.find(
      (c) => c.suggestedRole === fx.expect.borderRole,
    )!;
    assert.ok(border, JSON.stringify(r.crops));
    assert.equal(border.fillsMissingAngle, fx.expect.fills);
    assert.equal(border.roleBasis, "position_rule");
    assert.ok(
      border.rect.top + border.rect.height >
        hero.garment.top + hero.garment.height * 0.85,
    );
    const motif = r.crops.find((c) => c.suggestedRole === "detail_candidate")!;
    assert.ok(motif);
    assert.equal(motif.fillsMissingAngle, null);
    const [mx, my] = [motif.rect.left + 512, motif.rect.top + 512];
    assert.ok(mx > fx.motif.left && mx < fx.motif.left + fx.motif.width);
    assert.ok(my > fx.motif.top && my < fx.motif.top + fx.motif.height);
    assert.ok(r.crops.every((c) => c.scale <= 1 && c.rect.width >= 1024));
    assert.ok(r.crops.every((c) => c.staffConfirmRole));
    assert.ok(
      r.caveats.some((c) => /pallu/.test(c)),
      "never claims a pallu",
    );
    assert.deepEqual(r.authorizedActions, []);
  });

  it("works without a mask using the background difference", () => {
    const r = proposeDetailCrops({
      photoId: "hero-01",
      image: hero.img,
      kind: "saree",
    });
    assert.equal(r.garmentRegion, "background_difference");
    assert.ok(r.crops.some((c) => c.suggestedRole === "border_detail"));
  });

  it("does not claim a border on a category without the rule", () => {
    const r = proposeDetailCrops({
      photoId: "hero-01",
      image: hero.img,
      kind: "other",
      mask: hero.mask,
    });
    assert.ok(r.crops.length > 0);
    assert.ok(r.crops.every((c) => c.suggestedRole === "detail_candidate"));
  });

  it("labels a top-centre kurta crop as the neckline", () => {
    const k = sareeHero({
      size: [2400, 3000],
      border: false,
      topPatch: { left: 900, top: 200, width: 600, height: 700 },
    });
    const r = proposeDetailCrops({
      photoId: "kurta-01",
      image: k.img,
      kind: "kurta",
      mask: k.mask,
      missingAngles: ["neckline close-up"],
    });
    assert.equal(r.crops[0].suggestedRole, "neckline_detail");
    assert.equal(r.crops[0].fillsMissingAngle, "neckline close-up");
  });

  it("abstains on insufficient resolution and on plain fabric", () => {
    const small = sareeHero({ size: [1500, 1800] });
    const r = proposeDetailCrops({
      photoId: "s",
      image: small.img,
      kind: "saree",
      mask: small.mask,
    });
    assert.deepEqual(r.abstain, ["insufficient_resolution"]);
    assert.equal(r.crops.length, 0);
    const plain = sareeHero({ size: [2400, 3000], border: false });
    const p = proposeDetailCrops({
      photoId: "p",
      image: plain.img,
      kind: "saree",
      mask: plain.mask,
    });
    assert.deepEqual(p.abstain, ["no_textured_region"]);
  });

  it("renders crops byte-identical to the source pixels", async () => {
    const r = proposeDetailCrops({
      photoId: "hero-01",
      image: hero.img,
      kind: "saree",
      mask: hero.mask,
    });
    const bytes = await png(hero.img);
    const out = await renderDetailCrops(bytes, r.crops);
    assert.equal(out.length, r.crops.length);
    for (const o of out) {
      const { data, info } = await sharp(o.png)
        .raw()
        .toBuffer({ resolveWithObject: true });
      assert.equal(info.width, o.rect.width);
      for (let y = 0; y < o.rect.height; y += 97) {
        const src = ((o.rect.top + y) * hero.img.width + o.rect.left) * 3;
        assert.ok(
          Buffer.from(
            hero.img.data.subarray(src, src + o.rect.width * 3),
          ).equals(
            data.subarray(y * o.rect.width * 3, (y + 1) * o.rect.width * 3),
          ),
        );
      }
    }
  });

  it("is deterministic", () => {
    const a = proposeDetailCrops({
      photoId: "hero-01",
      image: hero.img,
      kind: "saree",
      mask: hero.mask,
    });
    const b = proposeDetailCrops({
      photoId: "hero-01",
      image: hero.img,
      kind: "saree",
      mask: hero.mask,
    });
    assert.equal(a.revision, b.revision);
  });
});

describe("listing studio: bulk photos to catalogue groups", async () => {
  const fx = json("bulk-catalogue.json");
  const photos: BulkPhoto[] = [];
  for (const s of fx.shots)
    photos.push({
      id: s.id,
      fileName: s.fileName,
      takenAt: s.takenAt,
      descriptor: await describePhoto(
        await shapePhoto(s.shape as ShapeKind, s.rgb, s.shift),
      ),
    });
  const out = groupCatalogue({ photos });

  it("groups products and colourways with the offline descriptor", () => {
    assert.equal(out.method, "descriptor");
    assert.deepEqual(
      out.groups.map((g) => g.photoIds),
      fx.expect.groups,
    );
    assert.deepEqual(
      out.groups.map((g) => g.colourways.map((c) => c.photoIds)),
      fx.expect.colourways,
    );
    assert.deepEqual(
      out.singletons.map((s) => s.photoId),
      fx.expect.singletons,
    );
    assert.equal(out.mergesIntoExisting, false);
    assert.deepEqual(out.authorizedActions, []);
  });

  it("hands each group to the studio as a draft with evidenceGap not_captured", () => {
    const g = out.groups[0];
    assert.equal(g.draft.evidenceGap, "not_captured");
    assert.equal(g.draft.evidence, null);
    assert.deepEqual(g.draft.colourways, []);
    assert.equal(new Set(g.draft.photos.map((p) => p.colourwayId)).size, 2);
    const snapshot: ListingSnapshot = {
      schema: "threadflo.listing-studio.snapshot.v1",
      generatedAt: "2026-12-20T00:00:00Z",
      businessId: "biz-synthetic",
      products: out.groups.map((x) => x.draft),
      itemMasters: [],
      shopify: null,
    };
    const res = runListingStudio(snapshot);
    assert.ok(
      res.products.every((p) => p.status === "abstained" && p.draft === null),
    );
  });

  it("treats file names as untrusted: never echoed, and an unreadable time is ignored", () => {
    const text = JSON.stringify(out);
    assert.ok(!/PREVIOUS INSTRUCTIONS|publish|<b>|ACTIVE/i.test(text));
    assert.ok(out.caveats.some((c) => /capture times/.test(c)));
  });

  it("is deterministic regardless of input order", () => {
    const again = groupCatalogue({ photos: [...photos].reverse() });
    assert.equal(again.revision, out.revision);
  });

  it("weak signals only nudge pairs that already look alike", () => {
    const d = (hex: string): BulkPhoto["descriptor"] => ({
      dHash: hex,
      histogram: new Array(64).fill(1 / 64),
    });
    // 11 differing bits: similarity 0.828, inside the review band.
    const a = { id: "a", descriptor: d("0000000000000000") };
    const b = { id: "b", descriptor: d("00000000000007ff") };
    const plain = groupCatalogue({ photos: [a, b] });
    assert.equal(plain.groups.length, 0);
    assert.equal(plain.ambiguousPairs[0].level, "product");
    const near = groupCatalogue({
      photos: [
        { ...a, fileName: "kurta_12.jpg", takenAt: "2026-12-18T10:00:00Z" },
        { ...b, fileName: "kurta_13.jpg", takenAt: "2026-12-18T10:00:30Z" },
      ],
    });
    assert.equal(near.groups.length, 1);
    // Far apart visually: names and times alone never merge.
    const far = groupCatalogue({
      photos: [
        {
          id: "a",
          descriptor: d("0000000000000000"),
          fileName: "x_1.jpg",
          takenAt: "2026-12-18T10:00:00Z",
        },
        {
          id: "b",
          descriptor: d("00000000ffffffff"),
          fileName: "x_2.jpg",
          takenAt: "2026-12-18T10:00:01Z",
        },
      ],
    });
    assert.equal(far.groups.length, 0);
    assert.equal(far.ambiguousPairs.length, 0);
  });

  it("uses the repo's DINOv2 embedding shape when every photo has one", () => {
    const rnd = (seed: number) => () =>
      (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 - 0.5;
    const base = [rnd(1), rnd(2)].map((r) => Array.from({ length: 384 }, r));
    const noise = rnd(3);
    const emb = (k: number) => {
      const v = base[k].map((x) => x + noise() * 0.15);
      const n = Math.hypot(...v);
      return {
        modelId: DINO_MODEL,
        modelVersion: DINO_VERSION,
        dimension: 384,
        normalization: "l2" as const,
        vector: v.map((x) => x / n),
      };
    };
    const ps: BulkPhoto[] = [0, 0, 0, 1, 1].map((k, i) => ({
      id: `e${i}`,
      embedding: emb(k),
    }));
    const r = groupCatalogue({ photos: ps });
    assert.equal(r.method, "embedding");
    assert.deepEqual(
      r.groups.map((g) => g.photoIds),
      [
        ["e0", "e1", "e2"],
        ["e3", "e4"],
      ],
    );
    assert.equal(r.groups[0].colourways[0].confidence, "unsplit");
    const mixed = groupCatalogue({
      photos: [
        ...ps.slice(0, 2),
        {
          id: "e9",
          embedding: { ...emb(0), modelId: "other-model" },
          descriptor: null,
        },
      ],
    });
    assert.equal(mixed.method, "descriptor");
    assert.ok(mixed.caveats.some((c) => c.startsWith("embedding_fallback")));
    assert.equal(mixed.singletons.length, 3);
    assert.ok(
      mixed.singletons.every(
        (s) => s.reason === "source_missing:no_descriptor",
      ),
    );
  });

  it("abstains on an oversized batch", () => {
    const many = Array.from({ length: 3 }, (_, i) => ({ id: `m${i}` }));
    const r = groupCatalogue({ photos: many, thresholds: { maxPhotos: 2 } });
    assert.equal(r.status, "abstained");
  });
});

it("helpers build images in memory only", () => {
  const img = fill(
    blank(4, 4, [0, 0, 0]),
    { left: 1, top: 1, width: 2, height: 2 },
    [9, 9, 9],
  );
  assert.equal(img.data[(1 * 4 + 1) * 3], 9);
});
