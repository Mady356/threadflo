/** Compose original 390×844 captures; no cropping, rescaling or hidden mismatches. */
const sharp = require("sharp"),
  fs = require("node:fs"),
  path = require("node:path");
const root = process.env.DESIGN_QA_ROOT || "/private/tmp/threadflo-fidelity-qa";
const destination =
  process.env.DESIGN_EVIDENCE_OUT ||
  "docs/implementation/2026-11-19/design-fidelity";
for (const folder of ["figma", "screenshots", "comparisons"])
  fs.mkdirSync(path.join(destination, folder), { recursive: true });
const pairs = [
  ["filters", "filters", "screenshots", "2268:237"],
  ["settings", "settings", "screenshots", "2268:229"],
  ["workers", "workers", "screenshots", "2188:12371"],
  ["customers", "customers", "screenshots", "2188:12347"],
  ["employees", "employees", "screenshots", "2188:12359"],
  ["items", "items", "screenshots", "2188:12314"],
  ["godowns", "godowns", "screenshots", "2188:12598"],
  ["more", "more", "screenshots", "2188:12248"],
  ["sales", "sales-real-data", "screenshots", "2251:296"],
  ["purchase", "purchase", "regression", "2188:30573"],
  ["jobs", "jobs", "regression", "2188:34411"],
];
(async () => {
  for (const [name, actual, folder, node] of pairs) {
    const reference = path.join(root, "figma", `${name}.png`),
      runtime = path.join(root, folder, `${actual}-390.png`);
    for (const file of [reference, runtime]) {
      const meta = await sharp(file).metadata();
      if (meta.width !== 390 || meta.height !== 844)
        throw Error("Unexpected viewport: " + file);
    }
    fs.copyFileSync(reference, path.join(destination, "figma", `${name}.png`));
    fs.copyFileSync(
      runtime,
      path.join(destination, "screenshots", `${actual}-390.png`),
    );
    const labels = Buffer.from(
      `<svg width="804" height="32"><rect width="804" height="32" fill="#fff"/><g font-family="sans-serif" font-size="13" fill="#1a1a2e"><text x="10" y="21">Figma ${node} · original frame</text><text x="414" y="21">Operational route · 390 × 844 · fictional data</text></g></svg>`,
    );
    await sharp({
      create: { width: 804, height: 876, channels: 4, background: "#e5dee7" },
    })
      .composite([
        { input: labels, left: 0, top: 0 },
        { input: reference, left: 0, top: 32 },
        { input: runtime, left: 414, top: 32 },
      ])
      .png()
      .toFile(path.join(destination, "comparisons", `${name}.png`));
  }
  for (const filename of fs
    .readdirSync(path.join(root, "screenshots"))
    .filter((name) => /\.png$/.test(name)))
    fs.copyFileSync(
      path.join(root, "screenshots", filename),
      path.join(destination, "screenshots", filename),
    );
  for (const [folder, file, output] of [
    ["screenshots", "results.json", "browser-states.json"],
    ["regression", "browser-results.json", "browser-regression.json"],
  ])
    fs.copyFileSync(
      path.join(root, folder, file),
      path.join(destination, output),
    );
  console.log("Comparison evidence: " + destination);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
