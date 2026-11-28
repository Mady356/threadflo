const assert = require("node:assert/strict");
const base = process.env.THREADFLO_AMENDMENT_BASE || "http://127.0.0.1:3211";
const url = new URL(base);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.protocol, "http:");
assert.equal(base, url.origin);
const output = process.env.THREADFLO_AMENDMENT_QA_OUT || "/private/tmp/threadflo-production-amendment-qa";
module.exports = { base, output };
