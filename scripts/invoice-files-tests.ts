import assert from "node:assert/strict";
import { invoiceFiles } from "../lib/smart-capture/invoice-files";
const file = (name: string, type = "") => new File(["fixture"], name, { type });
assert.equal(invoiceFiles([file("Invoice.PDF")])[0].type, "application/pdf");
assert.equal(
  invoiceFiles([file("scan.JPG", "application/octet-stream")])[0].type,
  "image/jpeg",
);
for (const [name, type] of [
  ["a.pdf", "application/pdf"],
  ["a.jpg", "image/jpeg"],
  ["a.png", "image/png"],
  ["a.webp", "image/webp"],
]) {
  const f = file(name, type);
  assert.equal(invoiceFiles([f])[0], f);
}
assert.throws(() => invoiceFiles([file("invoice.docx")]), /export to PDF/);
assert.throws(() => invoiceFiles([file("a.pdf"), file("b.png")]), /Do not mix/);
assert.throws(
  () => invoiceFiles(Array.from({ length: 9 }, () => file("a.jpg"))),
  /eight/,
);
assert.throws(() => invoiceFiles([new File([], "empty.pdf")]), /non-empty/);
assert.equal(invoiceFiles([file("a.png"), file("b.jpg")]).length, 2);
console.log(
  "PASS invoice formats, MIME omissions, identity preservation, mixed files, count and empty-file guards.",
);
