/* Original Figma 390x844 at left; operational route at right, unscaled.
 * Preview-only Figma device chrome is retained, not fabricated in the app. */
const sharp = require("sharp");
const fs = require("node:fs");
const out = "/private/tmp/threadflo-sales-v2-qa/issued-native";
(async () => {
  for (const name of [
    "I04",
    "I10",
    "I14",
    "I18",
    "I19",
    "I21",
    "I23",
    "I28",
    "I29",
    "I30",
    "I34",
    "I35",
    "I43",
    "I44",
    "I45",
  ]) {
    const inputs = [`${out}/figma/${name}.png`, `${out}/${name}.png`];
    for (const input of inputs) {
      const image = await sharp(input).metadata();
      if (image.width !== 390 || image.height !== 844)
        throw Error("Wrong source viewport " + input);
    }
    await sharp({
      create: { width: 780, height: 844, channels: 4, background: "#ffffff" },
    })
      .composite(inputs.map((input, i) => ({ input, left: i * 390, top: 0 })))
      .png()
      .toFile(`${out}/${name}-comparison.png`);
    console.log(
      `${name} compared without rescale/crop; comparison is not a parity certification`,
    );
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
