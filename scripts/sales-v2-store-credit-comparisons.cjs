/* Unscaled original reference (left) / actual 390x844 route (right).
 * Figma's 32px preview-only device status remains visible in its reference;
 * it is deliberately not copied into the application or cropped out here. */
const sharp = require("sharp");
const { existsSync } = require("node:fs");
const root = "/private/tmp/threadflo-sales-v2-qa/store-credit",
  core = "/private/tmp/threadflo-sales-v2-qa/minimal-returns";
(async () => {
  for (let i = 1; i <= 23; i++) {
    const name = `SC${String(i).padStart(2, "0")}`,
      directory = existsSync(`${root}/figma/${name}.png`) ? root : core,
      actual = existsSync(`${root}/${name}.png`) ? root : core;
    const inputs = [`${directory}/figma/${name}.png`, `${actual}/${name}.png`];
    for (const input of inputs) {
      const m = await sharp(input).metadata();
      if (m.width !== 390 || m.height !== 844)
        throw Error("Wrong original viewport: " + input);
    }
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#ffffff" },
    })
      .composite(inputs.map((input, j) => ({ input, top: 0, left: 390 * j })))
      .png()
      .toFile(`${root}/${name}-comparison.png`);
  }
  // Refresh the exact final M/SC core comparisons, including final QC-hold copy.
  for (const name of [
    "M02",
    "M03",
    "M04",
    "M05",
    "M06",
    "M09",
    "M10",
    "M11",
    "M12",
    "M13",
    "M14",
    "M15",
    "M16",
    "M17",
    "M18",
    "M19",
    "M20",
    "M21",
    "M22",
    "M23",
    "SC04",
    "SC05",
    "SC06",
    "SC07",
    "SC17",
    "SC18",
    "SC19",
    "SC20",
  ]) {
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#ffffff" },
    })
      .composite([
        { input: `${core}/figma/${name}.png`, top: 0, left: 0 },
        { input: `${core}/${name}.png`, top: 0, left: 390 },
      ])
      .png()
      .toFile(`${core}/${name}-comparison.png`);
  }
  console.log(
    "23 SC original/runtime pairs and final28 M/core-SC comparisons generated without rescaling/cropping.",
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
