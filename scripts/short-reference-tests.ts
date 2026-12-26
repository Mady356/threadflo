import assert from "node:assert/strict";
import { shortRefs } from "../lib/threadflo/short-reference";
assert.equal(shortRefs("SO/C58ABD4C26EB46D399DF960183E3B672 · 2 pcs"), "SO-E3B672 · 2 pcs");
assert.equal(shortRefs("SO-2048 · Aditi"), "SO-2048 · Aditi");
assert.equal(shortRefs("TF/2627/0000001"), "TF/2627/0000001");
assert.equal(shortRefs(undefined), "");
assert.equal(shortRefs("1 piece · PRD/6A2049160B85491E8E1FB825B537175A"), "1 piece · PRD-37175A");
console.log("PASS long Sales Order references are shortened for display only; other references are untouched.");
