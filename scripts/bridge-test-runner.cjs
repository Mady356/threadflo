// Runs the compiled Bridge tests. Maps "@/..." imports onto the build output
// (tsc keeps path aliases as written).
const path = require("node:path");
const Module = require("node:module");
const root = path.join(__dirname, ".bridge-test-build");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith("@/")) request = path.join(root, request.slice(2));
  return resolve.call(this, request, parent, ...rest);
};
require(path.join(root, "scripts", "bridge-tests.js"));
