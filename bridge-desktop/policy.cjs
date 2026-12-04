const methods = new Set([
  "status",
  "pair",
  "unpair",
  "discover",
  "workspace",
  "printLabelPage",
  "reprintLabels",
  "printQueue",
  "printReview",
  "printerEdit",
  "addPrinter",
  "printerAction",
  "disconnectErp",
  "tallyDiscover",
  "tallyConnect",
  "zohoReview",
  "tallyReview",
]);
function validateRequest(method, input = {}) {
  if (
    !methods.has(method) ||
    !input ||
    Array.isArray(input) ||
    typeof input !== "object"
  )
    throw Error("Unsupported Bridge action");
  if (Buffer.byteLength(JSON.stringify(input)) > 8192)
    throw Error("Request too large");
  const fields =
    {
      pair: ["code", "name"],
      addPrinter: ["systemName", "purpose"],
      printLabelPage: ["id","token","offset"],
      reprintLabels: ["id","token","selection"],
      printQueue: ["view", "cursor"],
      printReview: ["id", "token", "operation"],
      printerEdit: ["id", "field", "value"],
      printerAction: ["id", "operation"],
      disconnectErp: ["id"],
      tallyConnect: ["company", "companyGuid"],
      zohoReview: ["operation", "payload"],
      tallyReview: ["id", "operation", "payload"],
    }[method] || [];
  if (Object.keys(input).some((key) => !fields.includes(key)))
    throw Error("Unexpected Bridge field");
  for (const field of fields)
    if (
      typeof input[field] !== "string" ||
      !input[field].trim() ||
      input[field].length >
        (method === "reprintLabels" && field === "selection" ? 5000 : ["zohoReview", "tallyReview"].includes(method) && field === "payload" ? 6000 : 200)
    )
      throw Error(`Invalid ${field}`);
  if (
    method === "addPrinter" &&
    !["labels", "documents"].includes(input.purpose)
  )
    throw Error("Invalid printer purpose");
  if (
    method === "printerAction" &&
    !["test", "remove"].includes(input.operation)
  )
    throw Error("Invalid printer action");
  if (method === "reprintLabels" && !/^(?:[a-f0-9]{2})+$/.test(input.selection)) throw Error("Invalid label selection");
  if (method === "printLabelPage" && !/^(0|[1-9]\d{0,4})$/.test(input.offset)) throw Error("Invalid label offset");
  if (method === "printQueue" && !["pending", "history", "test"].includes(input.view))
    throw Error("Invalid print view");
  if (method === "printReview" && !["printed", "missing", "closed", "retryAll", "retryRemaining"].includes(input.operation))
    throw Error("Invalid print review");
  if (method === "printerEdit" && (!["name", "purpose"].includes(input.field) ||
    (input.field === "purpose" && !["labels", "documents"].includes(input.value))))
    throw Error("Invalid printer edit");
  return input;
}
function loopbackHost(host) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "print.localhost";
}
// Only the paired origin's Zoho settings page can leave the sandbox.
function allowedExternalLink(url, server) {
  let target, origin;
  try {
    target = new URL(url);
    origin = new URL(server || "https://app.threadflo.in");
  } catch {
    return false;
  }
  const loopback = loopbackHost(origin.hostname);
  if (origin.username || origin.password || target.username || target.password) return false;
  if (origin.protocol !== "https:" && !(origin.protocol === "http:" && loopback)) return false;
  return target.origin === origin.origin && target.pathname === "/more/settings/bridge/zoho" && !target.search && !target.hash;
}
module.exports = { validateRequest, allowedExternalLink };
