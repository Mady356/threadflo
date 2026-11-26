/* Every alias has its own freshly exported native target. No assumed parity
 * from a differently numbered state, crop, scaling or snapshot replacement. */
const sharp = require("sharp");
const out = "/private/tmp/threadflo-sales-v2-qa/issued-aliases";
(async () => {
  for (const state of [
    "N14",
    "N15",
    "N16",
    "N22",
    "N29",
    "N30",
    "N31",
    "N32",
    "T03",
    "T38",
    "T43",
  ]) {
    const inputs = [`${out}/figma/${state}.png`, `${out}/${state}.png`];
    for (const input of inputs) {
      const meta = await sharp(input).metadata();
      if (meta.width !== 390 || meta.height !== 844)
        throw Error("Unexpected viewport " + input);
    }
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#fff" },
    })
      .composite(
        inputs.map((input, index) => ({ input, left: index * 390, top: 0 })),
      )
      .png()
      .toFile(`${out}/${state}-comparison.png`);
    console.log(
      state + " native alias compared unscaled; no merchant certification",
    );
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
