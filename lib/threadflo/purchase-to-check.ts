import type { VoucherDocument } from './voucher-config';

/** Who may save a purchase, and so who checks one that Purchase staff prepared. */
export const mayCheckPurchases = (role: string | null | undefined) => ['owner', 'admin', 'manager'].includes(String(role || ''));

/** Set and cleared only by public.purchase_to_check(): this draft is waiting to be checked. */
export const sentToCheck = (doc: Pick<VoucherDocument, 'h'> | null | undefined) => Boolean(doc?.h?.sent_to_check);

export type PurchaseToCheck = {
  id: string;
  key: string;
  /** Who prepared it: their id opens their copy, their name is shown. */
  author: string;
  by: string;
  /** Prepared by the person reading the list, so they can take it back. */
  mine: boolean;
  sentAt: string;
  supplier: string;
  invoice: string;
  items: number;
  total?: number;
};

/** The author opens their own copy; whoever checks it opens the author's. */
export const toCheckHref = (row: Pick<PurchaseToCheck, 'id' | 'author' | 'mine'>) =>
  `/purchase/purchase-entry?draft=${encodeURIComponent(row.id)}${row.mine ? '' : `&by=${encodeURIComponent(row.author)}`}`;
