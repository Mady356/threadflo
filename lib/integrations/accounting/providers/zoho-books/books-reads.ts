/**
 * What the agents on a shop's Zoho Books may ask Zoho. This file can build exactly these requests, all of them GET:
 *   GET /invoices            invoices changed since a time
 *   GET /invoices/{id}       one invoice
 *   GET /customerpayments    payments received, by date
 *   GET /bills               supplier bills changed since a time
 *   GET /bills/{id}          one supplier bill, with the payments made against it
 *   GET /vendorpayments      payments made, changed since a time
 *   GET /banktransactions    bank lines nobody has explained (status=uncategorized)
 * It adds no permission: each is covered by the reading rights the sign-in already asks for (ZOHO_BOOKS_SCOPES).
 * It goes through ZohoBooksClient, whose write lock stays as it is, and only ever calls its `get`.
 *
 * Field names, from Zoho's own pages, read 1 January 2027 (stored copies of 31 December 2026); none was seen on a real account:
 *   https://www.zoho.com/books/api/v3/invoices/           last_modified_time, sort_column=created_time, per_page at most 200; balance, last_payment_date
 *   https://www.zoho.com/books/api/v3/customer-payments/  the sample's list is "customer_payments" with "invoice_number"; no "changed since" filter
 *   https://www.zoho.com/books/api/v3/bills/              last_modified_time, sort_order A or D; one bill has payments[].date
 *   https://www.zoho.com/books/api/v3/vendor-payments/    last_modified_time; bill_numbers
 *   https://www.zoho.com/books/api/v3/bank-transactions/  status=uncategorized, date_start; debit_or_credit is not explained there
 * Not confirmed: `date_start` on customer payments and `sort_order` on invoices are not on their pages. Neither is relied on.
 */
import { AccountingError } from "@/lib/integrations/accounting/errors";
import type { AccountingConnection } from "@/lib/integrations/accounting/types";
import { ZohoBooksClient } from "./client";
import { zohoAccessToken } from "./session";

/** `limit`: the calls or the time of this reading are used up. `gone`: Zoho says it has no such record, or will not take the question. `refused`: Zoho did not answer as expected. */
export class BooksReadStop extends Error { constructor(readonly why: "limit" | "gone" | "busy" | "sign_in" | "refused") { super("Zoho Books was not read: " + why); } }
export type BooksRow = Record<string, unknown>;
export type BooksPage = { rows: BooksRow[]; more: boolean };
export type BooksReadOptions = { connection: AccountingConnection; calls: number; until: number; fetch?: typeof fetch; token?: (connection: AccountingConnection) => Promise<string>; clock?: () => number };

const PER_PAGE = 200, ID = /^\d{1,40}$/;
/** "2026-12-28T02:02:51+0000", as Zoho's pages write a time. */
const stamp = (at: string) => new Date(at).toISOString().slice(0, 19) + "+0000";

export function booksReads(options: BooksReadOptions) {
  const { connection } = options, clock = options.clock ?? Date.now, token = options.token ?? zohoAccessToken;
  // One attempt for each call: a retry inside the client would be a call nobody counted.
  const client = new ZohoBooksClient({ fetch: options.fetch, attempts: 1 });
  let used = 0;
  const get = async (path: string, query: Record<string, string | number> = {}, again = true): Promise<BooksRow> => {
    if (used >= options.calls || clock() >= options.until) throw new BooksReadStop("limit");
    const accessToken = await token(connection);
    used += 1;
    try {
      return await client.get<BooksRow>({ path, query, organizationId: connection.provider_organization_id!, accessToken, apiDomain: connection.api_domain! });
    } catch (error) {
      // Zoho's own message is dropped here: it can quote the record it is about.
      const code = error instanceof AccountingError ? error.code : "", status = error instanceof AccountingError ? error.status : undefined;
      if (code === "auth_failed") {
        if (!again) throw new BooksReadStop("sign_in");
        connection.access_token_expires_at = null;
        return get(path, query, false);
      }
      throw new BooksReadStop(code === "rate_limited" ? "busy" : code === "validation_error" && status !== 403 ? "gone" : "refused");
    }
  };
  const list = async (path: string, keys: string[], query: Record<string, string | number>, page: number): Promise<BooksPage> => {
    const body = await get(path, { ...query, page, per_page: PER_PAGE }), rows = keys.map(key => body[key]).find(Array.isArray) as BooksRow[] | undefined;
    if (!rows) throw new BooksReadStop("refused");
    const more = (body.page_context as { has_more_page?: unknown } | null | undefined)?.has_more_page;
    return { rows, more: typeof more === "boolean" ? more : rows.length >= PER_PAGE };
  };
  const one = async (path: string, key: string, id: string): Promise<BooksRow> => {
    if (!ID.test(id)) throw new BooksReadStop("refused");
    const found = (await get(`${path}/${id}`))[key];
    if (!found || typeof found !== "object" || Array.isArray(found)) throw new BooksReadStop("refused");
    return found as BooksRow;
  };
  return {
    used: () => used,
    left: () => (clock() >= options.until ? 0 : options.calls - used),
    invoices: (since: string, page: number) => list("/invoices", ["invoices"], { last_modified_time: stamp(since), sort_column: "created_time", sort_order: "A" }, page),
    invoice: (id: string) => one("/invoices", "invoice", id),
    paymentsReceived: (fromDay: string, page: number) => list("/customerpayments", ["customerpayments", "customer_payments"], { date_start: fromDay, sort_column: "date" }, page),
    bills: (since: string, page: number) => list("/bills", ["bills"], { last_modified_time: stamp(since), sort_column: "created_time", sort_order: "A" }, page),
    bill: (id: string) => one("/bills", "bill", id),
    paymentsMade: (since: string, page: number) => list("/vendorpayments", ["vendorpayments"], { last_modified_time: stamp(since) }, page),
    unexplainedBankLines: (fromDay: string, page: number) => list("/banktransactions", ["banktransactions"], { status: "uncategorized", date_start: fromDay, sort_column: "date" }, page),
  };
}
export type BooksReads = ReturnType<typeof booksReads>;
