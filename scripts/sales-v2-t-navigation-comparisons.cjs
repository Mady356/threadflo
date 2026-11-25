/* Exact native exports and real operational-route viewport, no crop/rescale. */
const sharp = require("sharp"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const out = "/private/tmp/threadflo-sales-v2-qa/t-navigation";
(async () => {
  for (const c of JSON.parse(
    fs.readFileSync(out + "/results.json"),
  ).captures.filter((c) => c.node)) {
    const native = `${out}/figma/${c.state}.png`;
    for (const p of [native, c.path]) {
      const m = await sharp(p).metadata();
      assert.equal(m.width, 390);
      assert.equal(m.height, 844);
    }
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#fff" },
    })
      .composite([
        { input: native, left: 0, top: 0 },
        { input: c.path, left: 390, top: 0 },
      ])
      .png()
      .toFile(`${out}/${c.state}-comparison.png`);
    console.log(
      c.state + " exact-node comparison, not acceptance certification",
    );
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
