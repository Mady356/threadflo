const methods = new Set([
  "status",
  "pair",
  "unpair",
  "discover",
  "workspace",
  "printQueue",
  "printReview",
  "printerEdit",
  "addPrinter",
  "printerAction",
  "disconnectErp",
  "tallyDiscover",
  "tallyConnect",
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
      printQueue: ["view", "cursor"],
      printReview: ["id", "token", "operation"],
      printerEdit: ["id", "field", "value"],
      printerAction: ["id", "operation"],
      disconnectErp: ["id"],
      tallyConnect: ["company", "companyGuid"],
      tallyReview: ["id", "operation", "payload"],
    }[method] || [];
  if (Object.keys(input).some((key) => !fields.includes(key)))
    throw Error("Unexpected Bridge field");
  for (const field of fields)
    if (
      typeof input[field] !== "string" ||
      !input[field].trim() ||
      input[field].length >
        (method === "tallyReview" && field === "payload" ? 6000 : 200)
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
  if (method === "printQueue" && !["pending", "history", "test"].includes(input.view))
    throw Error("Invalid print view");
  if (method === "printReview" && !["printed", "missing", "closed", "retryAll", "retryRemaining"].includes(input.operation))
    throw Error("Invalid print review");
  if (method === "printerEdit" && (!["name", "purpose"].includes(input.field) ||
    (input.field === "purpose" && !["labels", "documents"].includes(input.value))))
    throw Error("Invalid printer edit");
  return input;
}
// Only this fixed account-settings page can leave the sandbox, in the system browser.
function allowedExternalLink(url) {
  return url === "https://app.threadflo.in/more/settings/bridge/zoho";
}
module.exports = { validateRequest, allowedExternalLink };
