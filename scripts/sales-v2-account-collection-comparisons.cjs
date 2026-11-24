/* Original approved references left, working operational route right. Neither
 * image is cropped/rescaled; native preview status chrome stays on the left. */
const sharp = require("sharp"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const out = "/private/tmp/threadflo-sales-v2-qa/account-collections";
(async () => {
  const evidence = JSON.parse(fs.readFileSync(`${out}/results.json`, "utf8"));
  for (const capture of evidence.captures.filter((row) => row.node)) {
    const name = capture.name;
    const native = `${out}/figma/${name}.png`;
    for (const path of [native, capture.path]) {
      const { width, height } = await sharp(path).metadata();
      assert.equal(width, 390);
      assert.equal(height, 844);
    }
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#fff" },
    })
      .composite([
        { input: native, left: 0, top: 0 },
        { input: capture.path, left: 390, top: 0 },
      ])
      .png()
      .toFile(`${out}/${name}-comparison.png`);
    console.log(
      `${name} native/app comparison; no inferred visual certification`,
    );
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
