import { demand, quantity, type Stock, type Effect } from "./workspace";
export type TransferLine = {
  id: string;
  stockId: string;
  custodyId?: string;
  productId: string;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  received: number;
  /** Never arrived and closed by a person, with a reason in the transfer's writeOffs. */
  writtenOff?: number;
};
export const transferOutstanding = (line: Pick<TransferLine, "quantity" | "received" | "writtenOff">) =>
  Math.round((line.quantity - line.received - (line.writtenOff || 0)) * 1000) / 1000;
export type Transfer = {
  id: string;
  entity: string;
  reference: string;
  revision: number;
  status: "draft" | "in_transit" | "arrived";
  from: string;
  to: string;
  date: string;
  lines: TransferLine[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  discrepancies?: {id: string; actor: string; at: string; reason: string; lines: {id: string; quantity: number}[];attachmentIds?:string[]}[];
  writeOffs?: {id: string; actor: string; actorName?: string; at: string; reason: string; note?: string; lines: {id: string; quantity: number}[]}[];
};
export type TransferAction = 'save' | 'dispatch' | 'arrive' | 'receive_now' | 'discrepancy' | 'write_off';
export type TransferWriteOff = {reason: string; note?: string; lines: {id: string; quantity: number}[]};
export type TransferDiscrepancy = {reason: string; lines: {id: string; quantity: number}[];attachmentIds?:string[]};
export function transferEffects(
  current: Transfer | null,
  input: Transfer,
  action: TransferAction,
  arrivals: { id: string; quantity: number }[],
  stocks: Stock[],
  actor: string,
  operation: string,
  now: string,
  uuid: () => string,
  discrepancy?: TransferDiscrepancy,
  writeOff?: TransferWriteOff,
  actorName?: string,
): { document: Transfer; effect: Effect } {
  const document = structuredClone(action === "arrive" || action === 'discrepancy' || action === 'write_off' ? current! : input),
    effect: Effect = {
      job: null,
      stocks: [],
      movements: [],
      event: {
        id: operation,
        action: "move",
        actor,
        at: now,
        payload: {
          transferId: input.id,
          transferAction: action,
          from: document?.from,
          to: document?.to,
        },
      },
    };
  demand(
    document && document.id === input.id && document.entity === input.entity,
    "Transfer identity changed",
  );
  demand(
    (current?.revision || 0) === input.revision,
    "Transfer changed. Reload before continuing",
  );
  demand(
    !current ||
      (current.status === "draft" && current.createdBy === actor) ||
      (['arrive', 'discrepancy', 'write_off'].includes(action) && current.status === "in_transit"),
    "This transfer cannot be edited in its current state",
  );
  demand(
    document.from && document.to && document.from !== document.to,
    "Choose different source and destination locations",
  );
  demand(
    /^\d{4}-\d{2}-\d{2}$/.test(document.date) &&
      Number.isFinite(Date.parse(document.date)) &&
      new Date(document.date).toISOString().slice(0, 10) === document.date,
    "Choose a valid transfer date",
  );
  demand(
    document.lines.length > 0 &&
      document.lines.length <= 100 &&
      new Set(document.lines.map((line) => line.stockId)).size ===
        document.lines.length,
    "Choose up to 100 unique stock rows",
  );
  const movement = (line: TransferLine, n: number, kind: string) =>
    effect.movements.push({
      id: uuid(),
      product_id: line.productId,
      from_location_id: document.from,
      to_location_id: document.to,
      from_entity_id: document.entity,
      to_entity_id: document.entity,
      movement_type: "transfer",
      quantity: n,
      reason: kind,
      related_entity_type: "godown_transfer",
      related_entity_id: document.id,
      authorized_by: actor,
      created_by: actor,
    });
  if (action === 'discrepancy') {
    demand(current?.status === 'in_transit', 'Choose a transfer in transit');
    demand(discrepancy && typeof discrepancy.reason === 'string' && discrepancy.reason.trim().length > 0 && discrepancy.reason.length <= 2000, 'Describe the discrepancy');
    demand(Array.isArray(discrepancy.lines) && discrepancy.lines.length > 0 && discrepancy.lines.length <= 100 && new Set(discrepancy.lines.map(line => line.id)).size === discrepancy.lines.length, 'Review discrepancy quantities');
    let total = 0;
    const lines = discrepancy.lines.map(report => {
      const line = document.lines.find(line => line.id === report.id);
      demand(line, 'Transfer line changed');
      const n = quantity(report.quantity, line.unit, true);
      const reported = (document.discrepancies || []).flatMap(record => record.lines).filter(row => row.id === line.id).reduce((sum, row) => sum + row.quantity, 0);
      demand(n <= Math.max(0, transferOutstanding(line) - reported), 'Discrepancy exceeds unreported outstanding quantity');
      total += n;
      return {id: line.id, quantity: n};
    }).filter(line => line.quantity > 0);
    demand(total > 0, 'Enter at least one discrepancy quantity');
    demand(!discrepancy.attachmentIds||(Array.isArray(discrepancy.attachmentIds)&&discrepancy.attachmentIds.length<=10&&new Set(discrepancy.attachmentIds).size===discrepancy.attachmentIds.length),'Review discrepancy photos');
    document.discrepancies = [...(document.discrepancies || []), {id: operation, actor, at: now, reason: discrepancy.reason.trim(), lines,...(discrepancy.attachmentIds?.length?{attachmentIds:[...discrepancy.attachmentIds]}:{})}];
    // Evidence only: unverified goods remain in transit. Nothing is written off
    // or made available at either location by reporting a discrepancy.
    effect.event.payload.discrepancy = document.discrepancies.at(-1);
  } else if (action === 'write_off') {
    demand(current?.status === 'in_transit', 'Choose a transfer on the way');
    const reason = String(writeOff?.reason || '').trim(), note = String(writeOff?.note || '').trim();
    demand(reason.length >= 3 && reason.length <= 200, 'Choose why it is missing');
    demand(note.length <= 500, 'Keep the note under 500 letters');
    demand(Array.isArray(writeOff?.lines) && writeOff!.lines.length > 0 && writeOff!.lines.length <= 100 &&
      new Set(writeOff!.lines.map(line => line.id)).size === writeOff!.lines.length, 'Choose what did not arrive');
    const lines = writeOff!.lines.map(row => {
      const line = document.lines.find(line => line.id === row.id);
      demand(line, 'Transfer line changed');
      const n = quantity(row.quantity, line.unit);
      const stock = stocks.find(stock => stock.id === line.custodyId);
      demand(stock && stock.status === 'in_transit' && stock.metadata.transferId === document.id &&
        stock.company_entity_id === document.entity, 'Transfer custody changed');
      demand(n <= transferOutstanding(line) && n <= stock.quantity, 'This is more than what is still to arrive');
      demand(stock.metadata.transferOriginalStatus !== 'reserved' && stock.metadata.ownership !== 'customer',
        'This is kept for a customer order. Change the order in Sales before writing it off');
      const left = Math.round((stock.quantity - n) * 1000) / 1000;
      effect.stocks.push({before: stock, after: {...stock, quantity: left, status: left ? 'in_transit' : 'archived'}});
      effect.stocks.push({before: null, after: {...stock, id: uuid(), quantity: n, status: 'archived',
        metadata: {...stock.metadata, condition: 'lost', lossReason: reason, writtenOffAt: now}}});
      line.writtenOff = Math.round(((line.writtenOff || 0) + n) * 1000) / 1000;
      effect.movements.push({
        id: uuid(), product_id: line.productId, from_location_id: document.from, from_entity_id: document.entity,
        movement_type: 'adjustment', quantity: n, reason: `Written off · ${reason}`,
        related_entity_type: 'godown_transfer', related_entity_id: document.id, authorized_by: actor, created_by: actor,
      });
      return {id: line.id, quantity: n};
    });
    document.writeOffs = [...(document.writeOffs || []), {id: operation, actor, ...(actorName ? {actorName} : {}), at: now, reason, ...(note ? {note} : {}), lines}];
    effect.event.payload.writeOff = document.writeOffs.at(-1);
    document.status = document.lines.every(line => transferOutstanding(line) === 0) ? 'arrived' : 'in_transit';
  } else if (action === "arrive") {
    demand(current?.status === "in_transit", "Choose a transfer in transit");
    demand(
      arrivals.length > 0 &&
        arrivals.length <= 100 &&
        new Set(arrivals.map((line) => line.id)).size === arrivals.length,
      "Review arrival quantities",
    );
    let total = 0;
    for (const arrival of arrivals) {
      const line = document.lines.find((line) => line.id === arrival.id);
      demand(line, "Transfer line changed");
      const n = quantity(arrival.quantity, line.unit, true);
      if (!n) continue;
      const stock = stocks.find((stock) => stock.id === line.custodyId);
      demand(
        stock &&
          stock.status === "in_transit" &&
          stock.metadata.transferId === document.id &&
          stock.company_entity_id === document.entity,
        "Transfer custody changed",
      );
      demand(
        n <= transferOutstanding(line) && n <= stock.quantity,
        "Arrival exceeds quantity still in transit",
      );
      const left = Math.round((stock.quantity - n) * 1000) / 1000;
      effect.stocks.push({
        before: stock,
        after: {
          ...stock,
          quantity: left,
          status: left ? "in_transit" : "archived",
        },
      });
      const restored = String(stock.metadata.transferOriginalStatus);
      demand(
        ["in_stock", "reserved", "damaged"].includes(restored),
        "Original stock status unavailable",
      );
      effect.stocks.push({
        before: null,
        after: {
          ...stock,
          id: uuid(),
          quantity: n,
          location_id: document.to,
          status: restored,
          metadata: { ...stock.metadata, transferArrivedAt: now },
        },
      });
      line.received = Math.round((line.received + n) * 1000) / 1000;
      movement(line, n, "Confirmed transfer arrival");
      total += n;
    }
    demand(total > 0, "Enter at least one received quantity");
    document.status = document.lines.every(
      (line) => transferOutstanding(line) === 0,
    )
      ? "arrived"
      : "in_transit";
  } else {
    for (const line of document.lines) {
      const stock = stocks.find((stock) => stock.id === line.stockId);
      demand(
        stock &&
          stock.company_entity_id === document.entity &&
          stock.location_id === document.from &&
          ["in_stock", "reserved", "damaged"].includes(stock.status),
        "Source availability changed",
      );
      const n = quantity(line.quantity, line.unit);
      demand(n <= stock.quantity, "Selected quantity exceeds source stock");
      demand(
        String(stock.metadata.physicalIdentityVersion) !== "1" ||
          (n === 1 && stock.quantity === 1),
        "A serialized piece cannot be split",
      );
      line.received = 0;
      delete line.writtenOff;
      if (action === "dispatch" || action === 'receive_now') {
        const left = Math.round((stock.quantity - n) * 1000) / 1000,
          custodyId = uuid();
        line.custodyId = custodyId;
        effect.stocks.push({
          before: stock,
          after: {
            ...stock,
            quantity: left,
            status: left ? stock.status : "archived",
          },
        });
        effect.stocks.push({
          before: null,
          after: {
            ...stock,
            id: custodyId,
            quantity: n,
            location_id: action === 'receive_now' ? document.to : stock.location_id,
            status: action === 'receive_now' ? stock.status : "in_transit",
            metadata: {
              ...stock.metadata,
              originStockId: stock.metadata.originStockId || stock.id,
              transferId: document.id,
              transferLineId: line.id,
              transferOriginalStatus: stock.status,
              transferDestination: document.to,
              ...(action === 'receive_now' ? {transferArrivedAt: now} : {}),
            },
          },
        });
        if (action === 'receive_now') line.received = n;
        movement(line, n, action === 'receive_now' ? 'Verified immediate transfer receipt' : "Dispatched · not yet arrived");
      }
    }
    document.status = action === 'receive_now' ? 'arrived' : action === "dispatch" ? "in_transit" : "draft";
    delete document.writeOffs;
    document.createdBy = current?.createdBy || actor;
    document.createdAt = current?.createdAt || now;
  }
  document.revision = input.revision + 1;
  document.updatedAt = now;
  return { document, effect };
}
