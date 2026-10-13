const { contextBridge, ipcRenderer } = require("electron");
// No generic invoke, filesystem, shell, URL or credential access in the renderer.
const invoke = (method, body = {}) =>
  ipcRenderer.invoke("bridge:request", method, body);
contextBridge.exposeInMainWorld(
  "threadfloBridge",
  Object.freeze({
    status: () => invoke("status"),
    workspace: () => invoke("workspace"),
    tallyReview: (id, operation, payload) => invoke("tallyReview", {id, operation, payload}),
    pair: (code, name) => invoke("pair", { code, name }),
    unpair: () => invoke("unpair"),
    discover: () => invoke("discover"),
    addPrinter: (systemName, purpose) =>
      invoke("addPrinter", { systemName, purpose }),
    printerAction: (id, operation) =>
      invoke("printerAction", { id, operation }),
    disconnectErp: (id) => invoke("disconnectErp", { id }),
    tallyDiscover: () => invoke("tallyDiscover"),
    tallyConnect: (company, companyGuid) =>
      invoke("tallyConnect", { company, companyGuid }),
  }),
);
