import type { ProductionOrder } from "./orders";

/** Owner-approved 2774:6079 contract. These records never replace a Job Issue. */
export type AmendmentPiece = {
  stockId: string;
  barcode: string;
  itemId: string;
  code: string;
  changeBlocked?: "pending" | "return_required" | null;
};
export type IssuedWork = {
  id: string;
  reference: string;
  worker: string;
  workerName: string;
  process: string;
  revision: number;
  issuedAt: string;
  status: string;
  groupId: string;
  items: {
    id: string;
    description: string;
    instructions: string;
    quantity: number;
    unit: string;
  }[];
  pieces: AmendmentPiece[];
};
export type ProductionAmendment = {
  id: string;
  orderId: string;
  jobId: string;
  itemId: string;
  worker: string;
  revision: number;
  originalInstructions: string;
  instructions: string;
  reason: string;
  pieces: AmendmentPiece[];
  requestedAt: string;
  requestedBy: string;
  staffName: string;
  response: null | {
    accepted: boolean;
    method: string;
    note: string;
    recordedAt: string;
    recordedBy: string;
    staffName: string;
  };
};
export type AmendmentContext = {
  version: 1;
  order: ProductionOrder & { contact?: string; internalNotes?: string };
  items: { id: string; issued: number; unissued: number; ambiguous: boolean }[];
  issues: IssuedWork[];
  requests: ProductionAmendment[];
};
export type ProductionEditItem = {
  id: string;
  quantity: number;
  description: string;
  instructions: string;
};
export type AmendmentCommand = {
  version: 1;
  entity: string;
  orderId: string;
  operationId: string;
  revision: number;
} & (
  | {
      action: "edit";
      due: string;
      contact: string;
      internalNotes: string;
      items: ProductionEditItem[];
    }
  | {
      action: "request";
      jobId: string;
      itemId: string;
      pieces: string[];
      instructions: string;
      reason: string;
    }
  | {
      action: "respond";
      requestId: string;
      accepted: boolean;
      method: string;
      note: string;
    }
);
