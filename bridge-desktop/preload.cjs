const { contextBridge, ipcRenderer } = require("electron");
// No generic invoke, filesystem, shell, URL or credential access in the renderer.
const invoke = (method, body = {}) =>
  ipcRenderer.invoke("bridge:request", method, body);
contextBridge.exposeInMainWorld(
  "threadfloBridge",
  Object.freeze({
    status: () => invoke("status"),
    startup: (enabled) => ipcRenderer.invoke("bridge:startup", enabled),
    workspace: () => invoke("workspace"),
    printQueue: (view, cursor) => invoke("printQueue", { view, cursor }),
    printLabelPage: (id,token,offset)=>invoke("printLabelPage",{id,token,offset}),
    reprintLabels: (id,token,selection)=>invoke("reprintLabels",{id,token,selection}),
    printReview: (id, token, operation) => invoke("printReview", { id, token, operation }),
    printerEdit: (id, field, value) => invoke("printerEdit", { id, field, value }),
    zohoReview: (operation, payload) => invoke("zohoReview", {operation, payload}),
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
