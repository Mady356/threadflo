/**
 * What an agent may add to a screen, and what one of its own pages holds. Pure: shared by the server and the screens.
 * Every text here is ready to show. No line carries a customer's name, phone number, e-mail address or street address.
 */
import { orderMoney } from "@/lib/threadflo/online-orders";

export type Row = { title: string; detail: string; value?: string; href?: string;
  /** In a group only: the one order this row is about, by Shopify's own number, so that no order stands in two groups. It never reaches the screen. */
  order?: string };

export type Line =
  /** One row, as the screen's own rows look. */
  | { kind: "row"; title: string; detail: string; value?: string; href?: string;
      /** On an invoice only: this row stands in place of the payment reminder, which is then not shown. */
      instead?: "payment-reminder" }
  /** A note above the screen's own content. */
  | { kind: "notice"; title: string; text: string; tone?: "information" | "attention" }
  /** A heading with labelled values under it, and one grey line after them. */
  | { kind: "values"; heading: string; values: [label: string, value: string][]; note?: string;
      /**
       * On an online order: this block tells of its parcel, and all that do become one (once.ts). It never reaches the screen.
       * `of`: the parcel whose state it gives. `state`, in "Where it is" only: the label of its one row on that state, which gives way
       * to another block `of` the same parcel. `inside`: the rows as they read in "Where it is", where their own heading is gone.
       */
      parcel?: { of?: string; state?: string; inside?: [label: string, value: string][] } }
  /** Online orders only: orders that come first in one tab, under their own heading. */
  | { kind: "group"; view: "to_send" | "done"; heading: string; rows: Row[];
      /** From an agent, until each order is in one group (once.ts): the heading goes after the number of rows; only the `first` are shown, and the rest are on `all`. */
      counted?: boolean; first?: number; all?: string }
  /** Online orders only: what to say on the row of an order already in the list, in place of its usual note. */
  | { kind: "flag"; order: string; text: string }
  /** An online order only: what to say about one item on it, after the number of pieces. */
  | { kind: "line_note"; line: string; text: string }
  /** Stock differences only: the likely reason, under one item. */
  | { kind: "reason"; item: string; text: string }
  /** An online order only: something to open. The most urgent is the button at its foot, the rest are rows under "More" (foot.ts). It never does anything by itself. */
  | { kind: "action"; label: string; href: string; external?: boolean };
export type AgentLine = Line & { agent: string };

export type ViewAction =
  | { kind: "link"; label: string; href: string; external?: boolean }
  /** Copies words to the clipboard, for the shop to paste somewhere. */
  | { kind: "copy"; label: string; text: string }
  /** Saves a small text file on the phone or computer. Nothing is sent anywhere. */
  | { kind: "download"; label: string; name: string; text: string }
  /** Lets the shop choose a file it downloaded from a provider. It is read, and what it says is shown. */
  | { kind: "file"; label: string; accept: string };
/** One of an agent's own pages: a list, or one record. */
export type View = {
  title: string; context?: string;
  /** One short line under the header, drawn as the status of an online order is: a dot and grey words. */
  status?: string;
  /** Something is left to do: the dot is in the app's colour, as it is for an order still to send. */
  open?: boolean;
  top?: string;
  sections: { heading?: string; rows?: Row[]; values?: [label: string, value: string][] }[];
  bottom?: string;
  /** The first is the button at the foot, beside Done. Any other is a row under "More" (foot.ts). */
  actions?: ViewAction[];
  /** Only rows under "More", for a page whose foot is Done alone. */
  more?: ViewAction[];
  /** Where Back goes. Without it, back to the agent's own switch page. */
  back?: string;
};

export const viewHref = (agent: string, view: string, params: Record<string, string> = {}) =>
  "/more/integrations/tells/view?" + new URLSearchParams({ agent, view, ...params });
export const tellsHref = (connection: string) => "/more/integrations/tells?connection=" + connection;
export const agentHref = (key: string, connection: string) => "/more/integrations/tells/agent?" + new URLSearchParams({ key, connection });

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const paise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "₹1,498": whole rupees, as the app writes them. For every amount that is not a line on a bank statement. */
export const money = (value: number) => rupees.format(Math.round(value) || 0);
/**
 * "₹18,412.00": always to the paisa. Only for a sum that has to match a bank statement, and what it is made of: what Razorpay or a
 * courier sent to the bank, and a bank line. Every row of such a list is written with it, so that they can be read down.
 */
export const bankMoney = (value: number) => paise.format(Math.round(value * 100) / 100 || 0);
/** An amount on an online order, in the currency of the shop. Rupees are whole; another currency is written as the app writes it. */
export const shopMoney = (value: number, currency: string) => currency === "INR" ? money(value) : orderMoney(value, currency);
/** Two amounts said to differ. Where whole rupees would make them look the same, both are given to the paisa. */
export const apart = (one: number, other: number): [string, string] => { const write = money(one) === money(other) ? bankMoney : money; return [write(one), write(other)]; };
const zone = "Asia/Kolkata";
/** "28 Dec", with the year only when it is not this one. India time. */
export function shortDay(iso: string, now = new Date()) {
  const date = new Date(iso), year = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric" }).format(value);
  return new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", ...(year(date) !== year(now) && { year: "numeric" }) }).format(date);
}
/** Whole India days from one moment to another. Yesterday evening to this morning is one. */
export function daysBetween(from: string, to: Date) {
  const day = (value: Date) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(value));
  return Math.round((day(to) - day(new Date(from))) / 86_400_000);
}
export const count = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
