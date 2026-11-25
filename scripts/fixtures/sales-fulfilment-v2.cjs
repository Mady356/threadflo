const { id, entity, location, products } = require("./design-fidelity.cjs");
function handoverFixture(kind = "first") {
  const order = {
    id: id(2400),
    entity,
    reference: "SO-2072",
    revision: 3,
    status: "open",
    customer: { id: id(2401), name: "Aditi Sharma", phone: "" },
    neededBy: "2026-11-28",
    lines: [
      {
        id: id(2402),
        kind: "ready",
        productId: products[0].id,
        name: "Cotton kurtas",
        code: "CK18",
        colour: "Navy",
        quantity: 2,
        unit: "pcs",
        estimatedRate: 1050,
        fulfilment: "Ready",
        instructions: "",
        instructionVersion: 1,
        invoiced: 2,
        cancelled: 0,
      },
      {
        id: id(2403),
        kind: "ready",
        productId: products[2].id,
        name: "Kids shirt",
        code: "KS14",
        colour: "Navy",
        quantity: 1,
        unit: "pcs",
        estimatedRate: 630,
        fulfilment: "Ready",
        instructions: "",
        instructionVersion: 1,
        invoiced: 1,
        cancelled: 0,
      },
      {
        id: id(2404),
        kind: "custom",
        name: "Custom lehengas",
        code: "REF-LH12",
        colour: "Maroon",
        quantity: 2,
        unit: "pcs",
        estimatedRate: 4000,
        fulfilment: "Make",
        instructions: "Original request",
        instructionVersion: 1,
        invoiced: kind === "first" ? 0 : 2,
        cancelled: 0,
      },
    ],
  };
  const visitId = id(
      kind === "combined" ? 2413 : kind === "final" ? 2412 : 2411,
    ),
    reference =
      kind === "combined"
        ? "SI-0103"
        : kind === "final"
          ? "SI-0102"
          : "SI-0101";
  const allocations = [],
    lines = [],
    documentLines = [];
  ["TF-001A", "TF-001B", "TF-002C", "TF-003D", "TF-003E"].forEach(
    (barcode, n) => {
      const demand = order.lines[n < 2 ? 0 : n === 2 ? 1 : 2];
      if (kind === "first" && n >= 3) return;
      const previous = kind === "final" && n < 3;
      const lineId = id(2420 + n),
        snapshot = {
          id: lineId,
          pid: demand.productId || products[0].id,
          name: demand.name,
          code: demand.code,
          qty: 1,
          unit: demand.unit,
          rate: demand.estimatedRate,
          stockBarcode: barcode,
          pieceColour: demand.colour,
          handover: "Collect later",
          sourceSalesOrderId: order.id,
          sourceSalesOrderLineId: demand.id,
        };
      allocations.push({
        visitId: previous ? id(2411) : visitId,
        lineId: demand.id,
        invoiceLineId: lineId,
        quantity: 1,
        handed: previous ? 1 : 0,
        returned: 0,
        reference: previous ? "SI-0101" : reference,
      });
      if (previous) return;
      documentLines.push(snapshot);
      lines.push({
        id: lineId,
        snapshot,
        quantity: 1,
        handed: 0,
        returned: 0,
        total: demand.estimatedRate,
        task_id: null,
        readiness: "Ready",
      });
    },
  );
  const total = lines.reduce((n, l) => n + l.total, 0),
    now = "2026-11-20T10:00:00Z";
  const visit = {
    id: visitId,
    status: "confirmed",
    revision: 1,
    operator: "u-owner",
    createdAt: now,
    updatedAt: now,
    document: {
      id: visitId,
      form: "si",
      h: {
        company_entity_id: entity,
        godown: location,
        date: "2026-11-20",
        party: order.customer.id,
        customer_name: order.customer.name,
        issued_invoice_number: reference,
      },
      lines: documentLines,
      conf: {},
      history: [],
    },
    context: { buyingFor: "", age: "", occasion: "", budget: "" },
    reactions: {},
    requests: [],
    filters: {
      query: "",
      category: "",
      occasion: "",
      liked: false,
      maxPrice: "",
    },
    view: "bill",
    scroll: 0,
    payments: [],
    noPurchaseReason: "",
  };
  const record = {
    id: visitId,
    company_entity_id: entity,
    revision: 1,
    status: "confirmed",
    document: visit,
    sale_id: id(2415),
    customer_id: order.customer.id,
    invoice_number: reference,
    total,
    paid: total,
    returned: 0,
    fulfilled: false,
    lines,
    receipts: [],
    events: [],
    created_at: now,
    updated_at: now,
  };
  const state = {
    version: 1,
    sourceProjectionVersion: 1,
    handoverCount:kind==="final"?1:0,
    order,
    preference: kind === "combined" ? "together" : "partial",
    revision: 1,
    pieces: [],
    hasMore: false,
    reservations: [],
    invoices: allocations,
    advances: [],
    advanceUsage: [],
    overview: { plans: [], workState: { unplanned: 0 } },
  };
  return { state, record, visitId };
}
function fulfilmentFixture(stage="default"){
 const f=handoverFixture("combined"),s=f.state,originalPieces=f.record.lines.map((l,n)=>({id:id(2450+n),product_id:l.snapshot.pid,location_id:location,barcode:l.snapshot.stockBarcode,quantity:1,colour:l.snapshot.pieceColour,size:"",unit:"pcs",retailPreset:l.snapshot.rate,revision:0,allocated_line:n>=3?s.order.lines[2].id:null,name:l.snapshot.name,code:l.snapshot.code}));
 s.order.revision=1;s.order.customer.phone="0000001234";s.order.lines.forEach(l=>l.invoiced=0);s.invoices=[];s.pieces=originalPieces.slice(0,3);s.overview={plans:[],workState:{unplanned:2}};
 const planned=["planned","ready","lastready"].includes(stage);
 if(planned){s.overview={plans:[{lineId:s.order.lines[2].id,quantity:2,productionOrderId:id(2460),reference:"PRD-312",issued:false}],workState:{unplanned:0}};}
 if(["held","planned","ready"].includes(stage))s.reservations=originalPieces.slice(0,3).map((p,n)=>({stock_id:p.id,line_id:s.order.lines[n<2?0:1].id,quantity:1}));
 if(stage==="ready")s.pieces=originalPieces;
 if(stage==="partial")s.preference="partial";
 if(["issued","handed","lastready"].includes(stage)){
  const first=handoverFixture("first");s.order=first.state.order;s.order.customer.phone="0000001234";s.invoices=first.state.invoices;s.preference="partial";s.pieces=[];s.advances=[{id:id(2470),amount:3000,remaining:1000,method:"UPI",reference:"",date:"2026-11-20"}];s.advanceUsage=[{id:id(2471),advanceId:id(2470),visitId:first.visitId,amount:2000,reference:"SI-0101",date:"2026-11-20"}];
  if(stage!=="issued"){s.invoices.forEach(i=>i.handed=i.quantity);s.handoverCount=1;}
  if(stage==="lastready")s.pieces=originalPieces.slice(3);
 }
 if(["fullyinvoiced","complete","combinedissued","combinedcomplete"].includes(stage)){
  const combined=stage.startsWith("combined"),issued=handoverFixture(combined?"combined":"final");s.order=issued.state.order;s.order.customer.phone="0000001234";s.invoices=issued.state.invoices;s.preference=combined?"together":"partial";s.pieces=[];s.overview={plans:[],workState:{unplanned:0}};s.handoverCount=combined?0:1;
  if(stage==="complete"||stage==="combinedcomplete"){s.invoices.forEach(i=>i.handed=i.quantity);s.handoverCount=combined?1:2;}
 }
 return {...f,state:s};
}
module.exports = { handoverFixture,fulfilmentFixture };
