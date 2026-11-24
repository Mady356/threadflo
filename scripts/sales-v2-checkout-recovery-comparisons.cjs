/* Unscaled native reference and actual operational-route captures. The
 * reference includes Figma's 32px preview-only device status, not app chrome. */
const sharp = require("sharp");
const out = "/private/tmp/threadflo-sales-v2-qa/checkout-recovery";
(async () => {
  for (const state of [
    "C32",
    "C33",
    "T22",
    "T23",
    "T24",
    "T25",
    "T31",
    "T32",
    "T33",
    "T34",
  ]) {
    const inputs = [`${out}/figma/${state}.png`, `${out}/${state}.png`];
    for (const input of inputs) {
      const meta = await sharp(input).metadata();
      if (meta.width !== 390 || meta.height !== 844)
        throw Error("Unexpected viewport " + input);
    }
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#ffffff" },
    })
      .composite(
        inputs.map((input, index) => ({ input, left: index * 390, top: 0 })),
      )
      .png()
      .toFile(`${out}/${state}-comparison.png`);
    console.log(
      `${state} unscaled comparison generated; not a parity certification`,
    );
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
