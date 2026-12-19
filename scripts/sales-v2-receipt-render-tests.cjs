/* Optional local rendered-document verification. Requires installed Poppler;
 * this is independent of the source/unit tests and never contacts an API. */
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = process.env.THREADFLO_RECEIPT_OUTPUT || "/private/tmp/threadflo-sales-v2-qa/collection-unit";
let pages = 0;
for (const name of [
  "hindi-receipt",
  "long-reference-receipt",
  "multipage-receipt",
]) {
  const file = `${path}/${name}.pdf`;
  const xml = execFileSync("pdftotext", ["-bbox", file, "-"], {
    encoding: "utf8",
  });
  const words = [
    ...xml.matchAll(
      /<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">/g,
    ),
  ];
  assert(words.length > 20, `${name}: actual rendered text exists`);
  for (const [, left, top, right, bottom] of words) {
    assert(
      +left >= 39 && +right <= 556,
      `${name}: rendered text stays inside horizontal margins (${left}, ${right})`,
    );
    assert(
      +top >= 19 && +bottom <= 805,
      `${name}: rendered text stays inside vertical margins (${top}, ${bottom})`,
    );
  }
  const text = execFileSync("pdftotext", ["-layout", file, "-"], {
    encoding: "utf8",
  });
  for (const word of ["मीरा", "वस्त्र", "हिन्दी", "कर्मचारी"])
    assert(
      text.includes(word),
      `${name}: original Indic source is copyable (${word})`,
    );
  assert(text.includes("₹11,900.00"), `${name}: unchanged receipt balance`);
  const count = (xml.match(/<page /g) || []).length;
  if (name === "multipage-receipt") assert(count > 1);
  pages += count;
}
console.log(
  `PASS Poppler rendered bounds, original Indic ActualText, unchanged balances and pagination across ${pages} pages. Inspect the generated PNGs separately; bounds do not prove visual fidelity.`,
);
