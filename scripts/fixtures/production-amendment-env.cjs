const assert = require("node:assert/strict");
const base = process.env.THREADFLO_AMENDMENT_BASE || "http://127.0.0.1:3211";
const url = new URL(base);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.protocol, "http:");
assert.equal(base, url.origin);
const output = process.env.THREADFLO_AMENDMENT_QA_OUT || "/private/tmp/threadflo-production-amendment-qa";
function assertAmendmentDatabase(url) {
  assert.equal(url.hostname, "127.0.0.1");
  if (url.port === "55598") {
    assert.equal(url.pathname, "/threadflo_production_isolated_amendments_unified");
  } else {
    assert.equal(url.port, "55498");
    assert.match(url.pathname, /^\/threadflo_production_isolated_amendments_20261125[a-z]$/);
  }
}
module.exports = { base, output, assertAmendmentDatabase };
