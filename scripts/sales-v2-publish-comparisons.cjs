/** Mechanical packaging of existing, hash-checked native/application pairs.
 * This does not generate fixture data, crop images or certify visual parity. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, ".."),
  matrix = JSON.parse(
    fs.readFileSync(path.join(root, "docs/sales-v2/state-matrix.json"), "utf8"),
  );
const destination = path.join(root, "docs/sales-v2/evidence/comparisons"),
  sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
fs.mkdirSync(destination, { recursive: true });
const entries = [];
for (const row of matrix.rows) {
  const source = row.evidence.comparison;
  if (!source) {
    entries.push({
      state: row.state,
      node: row.figmaId,
      status: "NOT VERIFIED",
      reason: row.sourceOnlyPreview
        ? "Source-only preview; no runtime screen invented"
        : "No working application comparison yet",
    });
    continue;
  }
  assert(
    source.startsWith("/private/tmp/threadflo-sales-v2-qa/"),
    "Only this task's reviewed fictional QA sources may be packaged",
  );
  const bytes = fs.readFileSync(source),
    digest = sha(bytes);
  assert.equal(
    digest,
    row.evidence.comparisonSHA256,
    `${row.state}: regenerate the matrix before packaging changed evidence`,
  );
  assert(
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  );
  const file = `${row.state}-native-app.png`;
  fs.copyFileSync(source, path.join(destination, file));
  entries.push({
    state: row.state,
    node: row.figmaId,
    file: `comparisons/${file}`,
    sha256: digest,
    bytes: bytes.length,
    visual: row.visualStatus,
    functional: row.functionalStatus,
    sourceApplicationSHA256: row.evidence.applicationSHA256,
    sourceNativeSHA256: row.evidence.nativeSHA256,
  });
}
const manifest = {
  scope:
    "Unscaled native-left/application-right screenshots; fictional local operational records. Images and PASS labels have different scopes; see state-matrix.json.",
  baseline: matrix.baseline,
  codeFingerprint: matrix.codeFingerprint,
  merchantFrames: matrix.merchantFrames,
  packaged: entries.filter((e) => e.file).length,
  pending: entries.filter((e) => !e.file).length,
  entries,
};
fs.writeFileSync(
  path.join(root, "docs/sales-v2/evidence/artifact-index.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(
  `PASS packaged${manifest.packaged} exact existing comparisons; ${manifest.pending} explicitly pending/source-only. No image rescaling or visual-status promotion.`,
);
