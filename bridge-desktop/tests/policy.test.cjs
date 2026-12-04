const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validateRequest } = require("../policy.cjs");
test("IPC only accepts typed narrow actions", () => {
  assert.deepEqual(validateRequest("status", {}), {});
  assert.throws(() => validateRequest("exec", { command: "x" }));
  assert.throws(() =>
    validateRequest("tallyDiscover", { url: "http://example.com" }),
  );
  assert.throws(() =>
    validateRequest("pair", { code: "x", name: "x", businessId: "foreign" }),
  );
  assert.throws(() =>
    validateRequest("addPrinter", { systemName: "x", purpose: "shell" }),
  );
  assert.deepEqual(
    validateRequest("pair", { code: "ABCDEF", name: "Counter" }),
    { code: "ABCDEF", name: "Counter" },
  );
});
test("rejects payload and native authority escalation", () => {
  for (const input of [null, [], "text", { url: "file:///etc/passwd" }])
    assert.throws(() => validateRequest("workspace", input));
  assert.throws(() =>
    validateRequest("pair", { code: "x".repeat(9000), name: "x" }),
  );
  assert.throws(() =>
    validateRequest("printerAction", { id: "x", operation: "reprintAll" }),
  );
  assert.throws(() =>
    validateRequest("disconnectErp", { id: "x", businessId: "foreign" }),
  );
  assert.deepEqual(
    validateRequest("printerAction", { id: "x", operation: "test" }),
    { id: "x", operation: "test" },
  );
});

test("only the fixed Zoho settings URL can open in the system browser", () => {
  const { allowedExternalLink } = require("../policy.cjs");
  const url = "https://app.threadflo.in/more/settings/bridge/zoho";
  assert.equal(allowedExternalLink(url), true);
  for (const unsafe of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://example.com",
    url + "?next=evil",
    url + "#x",
    url.replace("https:", "http:"),
    url.replace("app.threadflo.in", "app.threadflo.in.evil.test"),
  ])
    assert.equal(allowedExternalLink(unsafe), false);
  const staging = "https://staging.threadflo.in/more/settings/bridge/zoho";
  assert.equal(allowedExternalLink(staging, "https://staging.threadflo.in"), true);
  assert.equal(allowedExternalLink(staging, "https://app.threadflo.in"), false);
  assert.equal(allowedExternalLink(url, "https://staging.threadflo.in"), false);
  assert.equal(allowedExternalLink("http://127.0.0.1:3000/more/settings/bridge/zoho", "http://127.0.0.1:3000"), true);
  assert.equal(allowedExternalLink("http://localhost.evil.com/more/settings/bridge/zoho", "http://localhost.evil.com"), false);
});

test("desktop queue reads and reviews cannot supply scope or replacement labels", () => {
  assert.deepEqual(validateRequest("printQueue", { view: "history", cursor: "first" }), { view: "history", cursor: "first" });
  assert.throws(() => validateRequest("printQueue", { view: "history", cursor: "first", businessId: "foreign" }));
  assert.throws(() => validateRequest("printQueue", { view: "documents", cursor: "first" }));
  assert.throws(() => validateRequest("printReview", { id: "one", token: "x", operation: "retryAll", labelIds: ["replacement"] }));
  assert.throws(() => validateRequest("printReview", { id: "one", token: "x", operation: "print" }));
  assert.throws(() => validateRequest("printerEdit", { id: "one", field: "device_id", value: "other" }));
  assert.throws(() => validateRequest("printerEdit", { id: "one", field: "purpose", value: "driver" }));
});

test("selected reprints accept bounded original-label positions", () => {
  const original = { id: "original", token: "revision" };
  for (const selection of ["", "0", "gg", "01".repeat(2501)]) {
    assert.throws(() =>
      validateRequest("reprintLabels", { ...original, selection }),
    );
  }
  assert.deepEqual(
    validateRequest("reprintLabels", { ...original, selection: "05" }),
    { ...original, selection: "05" },
  );
  assert.throws(() =>
    validateRequest("printLabelPage", { ...original, offset: "-1" }),
  );
});
