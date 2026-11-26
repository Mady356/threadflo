/* Side-by-side comparison: reference frame (left) vs rendered app (right), full 390×844 and a 3× crop of the item card.
 * Usage: node scripts/integration/compare-crop.cjs <reference.png> <app.png> <refCardY> <appCardY> <out-prefix> */
const sharp = require("sharp");
const [ref, app, refY, appY, out] = process.argv.slice(2);
(async () => {
  const full = await Promise.all([ref, app].map((f) => sharp(f).resize(390, 844, { fit: "contain", background: "#fff" }).png().toBuffer()));
  await sharp({ create: { width: 796, height: 844, channels: 3, background: "#e8e2ec" } })
    .composite([{ input: full[0], left: 0, top: 0 }, { input: full[1], left: 406, top: 0 }]).png().toFile(`${out}-full.png`);
  const crop = await Promise.all([[ref, +refY], [app, +appY]].map(([f, y]) => sharp(f).extract({ left: 14, top: y, width: 362, height: 160 }).resize(1086, 480, { kernel: "nearest" }).png().toBuffer()));
  await sharp({ create: { width: 1086, height: 980, channels: 3, background: "#e8e2ec" } })
    .composite([{ input: crop[0], left: 0, top: 0 }, { input: crop[1], left: 0, top: 500 }]).png().toFile(`${out}-card-3x.png`);
})();
