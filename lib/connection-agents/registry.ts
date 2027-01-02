/**
 * The agents that run on a shop's connections. Figma: "Agents on connections · proposed", sections AC0 to AC10 (1 Jan 2027).
 * PROPOSED, NOT APPROVED. Each is off unless Threadflo released it for the business (lib/connection-agents/release.ts)
 * AND an owner or admin switched it on under its connection.
 *
 * None has a menu, a name on a screen or a badge. Each adds a line to a screen people already use, only when there is
 * something to say. None changes anything at a provider: they read and tell. Pure: shared by the server and the screens.
 */
export const CONNECTIONS = ["shopify", "shiprocket", "delhivery", "razorpay", "zoho_books", "meta_ads"] as const;
export type Connection = (typeof CONNECTIONS)[number];
export const CONNECTION_NAMES: Record<Connection, string> = { shopify: "Shopify", shiprocket: "Shiprocket", delhivery: "Delhivery", razorpay: "Razorpay", zoho_books: "Zoho Books", meta_ads: "Meta ads" };
/** Where each connection's own screen is, to go back to. */
export const CONNECTION_PAGES: Record<Connection, string> = { shopify: "/more/integrations/shopify", shiprocket: "/more/integrations/shiprocket", delhivery: "/more/integrations/delhivery",
  razorpay: "/more/integrations/razorpay", zoho_books: "/more/integrations/zoho", meta_ads: "/more/integrations/meta-ads" };

/** The screens a line can be added to. */
export const SLOTS = ["sales_orders", "online_orders", "online_order", "stock_differences", "items", "item", "item_returns", "jobs", "invoice", "supplier"] as const;
export type Slot = (typeof SLOTS)[number];

/** A number the shop can change. Every one is a first guess of ours, not a measured figure. */
export type AgentSetting = { key: string; label: string; unit: "days" | "rupees"; start: number; min: number; max: number };
export type AgentInfo = {
  key: string;
  /** Its number in the list agreed with the founder. 18 has two parts. */
  number: number;
  name: string;
  /** The connections whose list shows its switch. It can be switched on when any of them is connected. */
  homes: Connection[];
  slots: Slot[];
  /** Its own list or page, opened from its switch page while it is on. */
  mainView?: string;
  /** That view is drawn by one of the app's own screens, at this address, and not as an agent's page. */
  page?: string;
  /** An example line from a made-up shop. */
  example: { title: string; detail: string; value: string };
  /** Ends the sentence “It shows on …”. */
  where: string;
  reads: string;
  never: string;
  settings?: AgentSetting[];
  /** About the shop's money: only an owner or admin sees its lines and pages. The rest follow the screen they are on. */
  ownerOnly?: boolean;
};

/** "Orders that need you" is a view of Online orders (components/threadflo/sales/OnlineOrders.tsx). */
export const NEED_YOU = "/sales/orders/online?view=need_you";
const agent = (number: number, key: string, name: string, homes: Connection[], slots: Slot[], example: [string, string, string], where: string, reads: string, never: string, more: Pick<AgentInfo, "mainView" | "page" | "settings" | "ownerOnly"> = {}): AgentInfo =>
  ({ number, key, name, homes, slots, example: { title: example[0], detail: example[1], value: example[2] }, where, reads, never, ...more });

export const AGENTS: AgentInfo[] = [
  agent(1, "orders-need-you", "Orders that need you", ["shopify"], ["sales_orders", "online_order"], ["6 online orders need you", "2 failed deliveries · 1 came back · 3 others", ""], "Sales Orders, and on each order",
    "What the other lines you switched on have found, and where each order is. It reads nothing new.", "It decides nothing. It only gathers what needs a person.", { mainView: "list", page: NEED_YOU }),
  agent(2, "can-go-today", "Orders that can go today", ["shopify"], ["online_orders", "online_order"], ["#1041", "Waits for Ramesh · 1 pc due Thursday", "₹749"], "Online orders, and on each order",
    "From Shopify: the items on each order. From Threadflo: pieces in the shop and pieces with a karigar.", "It does not hold a piece, promise the customer a date or change the order."),
  agent(3, "sale-not-recorded", "Sent, sale not recorded", ["shopify"], ["online_orders", "online_order"], ["#1036", "Sent 29 Dec · no sale recorded", "Record"], "Online orders, under Sent",
    "From Shopify: which orders were sent. From Threadflo: which of them have a sale recorded. From the courier, if one is connected: whether the parcel is lost or came back.", "It does not record the sale or change stock. Staff do.",
    { mainView: "list", settings: [{ key: "days", label: "List orders sent in the last", unit: "days", start: 30, min: 1, max: 60 }] }),
  agent(4, "custom-orders", "Custom orders to make", ["shopify"], ["jobs", "online_order"], ["4 custom orders to make", "Oldest ordered 2 days ago", ""], "Production, under Jobs",
    "From Shopify: what the customer asked for on a custom piece, such as the words to print. Only while the order waits to be sent, and not phone numbers or e-mail addresses.", "It does not start a job or message the customer.", { mainView: "list" }),
  agent(5, "stock-reasons", "Why stock differs", ["shopify"], ["stock_differences"], ["Trail Cap · Rust", "Likely: 1 sent on order #1036, and no sale is recorded.", ""], "Stock differences",
    "What Stock differences already compares, online orders that were sent, and what was sold in the shop lately.", "It does not change Shopify’s number or Threadflo’s.",
    { settings: [{ key: "days", label: "Look at shop sales from the last", unit: "days", start: 30, min: 1, max: 90 }] }),
  agent(6, "not-on-website", "Not on your website", ["shopify"], ["items"], ["14 pieces are not on your website", "Finished, in the shop, no listing matched", ""], "Items",
    "From Shopify: which products it has. From Threadflo: finished pieces in the shop.", "It does not put anything on Shopify.", { mainView: "list" }),
  agent(7, "listing-check", "Listing check", ["shopify"], ["item"], ["Online listing", "One photo · no description · XL sold out", ""], "Item details",
    "From Shopify: how many photos each matched product has, whether it has a description, which choices are sold out, and the address of its page.", "It does not edit the listing."),
  agent(8, "return-reasons", "Why pieces come back", ["shopify"], ["item_returns"], ["Too small · said online", "Navy / M · orders #1012 and #1020", "2 pcs"], "Item details, under Returns",
    "From Shopify: the reason chosen for each returned item. The customer’s own note is not kept.", "It does not accept, refuse or refund a return.", { mainView: "list" }),
  agent(9, "inside-shopify", "Inside Shopify", ["shopify"], [], ["In the shop", "3 pcs · 2 with a karigar, due Thursday", ""], "Shopify’s own product page. This is a trial, and it shows nothing until Threadflo’s card is added in Shopify",
    "Pieces in the shop and with a karigar, for the product open in Shopify. Anyone who can open products in your Shopify can see them.", "It changes nothing in Shopify and shows no customer, order or price."),
  agent(10, "failed-deliveries", "Failed deliveries", ["shiprocket", "delhivery"], ["online_orders", "online_order"], ["#1038", "Customer not available · 2nd try", "Answer"], "Online orders, under Sent",
    "From the courier: each parcel’s status, the courier’s reason and the number of tries. No name, phone number or address is kept.", "It does not answer the courier or message the customer."),
  agent(11, "parcels-not-moving", "Parcels not moving", ["shiprocket", "delhivery"], ["online_orders", "online_order"], ["#1035", "No news since 26 Dec · 5 days", "₹749"], "Online orders, under Sent",
    "From the courier: each parcel’s status and when it last had news. No name, phone number or address is kept.", "It does not contact the courier or the customer, and it changes nothing at the courier or in your stock.",
    { settings: [{ key: "pickupDays", label: "Not picked up after", unit: "days", start: 2, min: 1, max: 10 }, { key: "scanDays", label: "No news for", unit: "days", start: 3, min: 1, max: 15 }] }),
  agent(12, "came-back", "Parcels that came back", ["shiprocket", "delhivery"], ["online_orders", "online_order"], ["#1031", "Reached you 28 Dec, says the courier", "Check in"], "Online orders, then the returns check",
    "From the courier: parcels on their way back, and the day each one reached you. From Threadflo: whether the pieces were taken back, when the sale was recorded from the order.", "It does not add stock. You check each piece in.",
    { settings: [{ key: "keepDays", label: "Listed for", unit: "days", start: 14, min: 3, max: 60 }] }),
  agent(13, "cash-owed", "Cash on delivery owed", ["shiprocket"], ["online_orders"], ["#1029", "Delivered 21 Dec · 11 days", "₹1,498"], "its own list, from Online orders",
    "From Shiprocket: delivered cash-on-delivery parcels, and whether each was paid out.", "It never marks an order paid.",
    { mainView: "list", settings: [{ key: "lateDays", label: "Late after", unit: "days", start: 9, min: 2, max: 30 }], ownerOnly: true }),
  agent(14, "weight-charges", "Weight charges", ["shiprocket"], [], ["#1026 · Trail Cap · Olive", "Charged 1.5 kg · usually 0.5 kg", "₹138 extra"], "its own list, from Shiprocket",
    "From Shiprocket: parcels it charged at a higher weight, and what the same piece weighed before.", "It does not question a charge. You do, in Shiprocket.", { mainView: "list" , ownerOnly: true }),
  agent(15, "risky-orders", "Risky orders", ["shiprocket"], ["online_order"], ["Shiprocket marks this order high risk", "Ring to confirm before you send it, or ask for part of the money first.", ""], "the order, before it is sent",
    "From Shiprocket: its own risk band for each cash-on-delivery order. No PIN code is kept.", "It does not cancel or hold the order."),
  agent(16, "wallet-low", "Wallet running low", ["shiprocket"], ["online_orders"], ["Shiprocket wallet: ₹212", "A usual day’s labels cost about ₹1,100. Add money before you book.", ""], "Online orders, under To send",
    "From Shiprocket: the wallet balance, and what recent parcels cost.", "It does not add money.", { ownerOnly: true }),
  agent(17, "follow-parcels", "Follow parcels", ["delhivery"], ["online_order"], ["Delhivery says", "In transit · Pune hub", ""], "the order",
    "From Delhivery: the status of each waybill number you add or Shopify holds. Delhivery cannot list a shop’s parcels. No name, phone number or address is kept.", "It does not book, cancel or change a parcel."),
  agent(18, "payout-file", "Payout file", ["delhivery"], [], ["#1023", "Delivered 24 Dec · waybill ending 9012", "₹749"], "its own list, from Delhivery",
    "The payout file you download from Delhivery One. Only waybill numbers, dates, references and amounts are kept.", "It never marks an order paid.", { mainView: "list" , ownerOnly: true }),
  agent(18, "weight-claim", "Weight claim file", ["delhivery"], [], ["Waybill ending 7781", "Charged 1.5 kg · entered 0.45 kg", "₹96"], "its own list, from Delhivery",
    "The weight file you download from Delhivery One, with the weight you entered when you booked each parcel. Nothing from it is kept.", "It does not send the claim. You upload the file in Delhivery One.", { mainView: "list" , ownerOnly: true }),
  agent(19, "check-payment", "Check a payment", ["razorpay"], ["invoice"], ["Says it is paid?", "Look for the payment in Razorpay", "Look"], "the invoice",
    "From Razorpay: payments of that amount in the last few days. No name, phone number or e-mail address is kept.", "It never marks an invoice paid.",
    { settings: [{ key: "lookDays", label: "Look back", unit: "days", start: 7, min: 1, max: 30 }] }),
  agent(20, "online-payments", "Online payments", ["razorpay"], [], ["30 Dec · ₹41,302.00", "14 orders · ₹42,300.00 less ₹998.00 fees", "Ref 8810"], "its own list, from Razorpay",
    "From Razorpay: what was sent to your bank, and the fees taken.", "It changes nothing in Razorpay.", { mainView: "list" , ownerOnly: true }),
  agent(21, "questioned-payments", "Questioned payments", ["razorpay"], ["sales_orders"], ["A bank is questioning ₹3,499", "Order #1019 · answer by 6 Jan", ""], "Sales, then its own page",
    "From Razorpay: payments a bank is questioning, and the date to answer by. From Threadflo: the bill, when the sale was recorded from the order.", "It does not answer the bank. You send the proof in Razorpay.", { mainView: "list" , ownerOnly: true }),
  agent(22, "refunds-not-sent", "Refunds not sent", ["razorpay"], ["online_order"], ["Razorpay says", "Failed 29 Dec · not sent again", ""], "the order",
    "From Razorpay: whether each refund went. From Shopify: which orders were refunded.", "It does not send a refund.",
    { settings: [{ key: "waitDays", label: "Still waiting after", unit: "days", start: 3, min: 1, max: 15 }] }),
  agent(23, "invoices-disagree", "Invoices that disagree", ["zoho_books"], ["invoice"], ["Zoho Books says paid", "₹20,000 on 28 Dec · still open here", "Check"], "the invoice",
    "From Zoho Books: invoices, and the payments recorded against them.", "It does not mark an invoice paid, here or in Zoho Books."),
  agent(24, "bank-lines", "Unexplained bank lines", ["zoho_books"], [], ["28 Dec · ₹18,412.00", "Shiprocket’s payout for 9 orders", ""], "its own list, from Zoho Books",
    "From Zoho Books: bank lines nobody has matched. From Shiprocket, Delhivery and Razorpay, if they are connected: what they paid out. No account number is kept.", "It does not match or change anything in Zoho Books.",
    { mainView: "list", settings: [{ key: "payoutDays", label: "Payout and bank line at most this far apart", unit: "days", start: 3, min: 0, max: 15 }, { key: "lookBackDays", label: "Bank lines from the last", unit: "days", start: 90, min: 7, max: 365 }], ownerOnly: true }),
  agent(25, "supplier-bills", "Supplier bills that differ", ["zoho_books"], ["supplier"], ["Zoho Books differs", "PUR-1042 is ₹8,840 there, ₹9,240 here", ""], "Supplier details",
    "From Zoho Books: supplier bills, and what was paid against them.", "It changes no bill, here or in Zoho Books.", { ownerOnly: true }),
  agent(26, "sending-costs", "Sending costs", ["shiprocket"], [], ["Freight", "86 parcels", "₹6,020"], "its own page, from Shiprocket",
    "From Shiprocket: what each parcel cost. From Razorpay, if it is connected: payment fees.", "It shows costs. It never shows profit.", { mainView: "month" , ownerOnly: true }),
  agent(27, "adverts-sold-out", "Adverts for sold-out pieces", ["meta_ads"], ["item"], ["Advert running", "₹640 spent yesterday · XL is sold out", ""], "Item details",
    "From Meta: what each advert spent, and the product it points to.", "It does not pause, edit or create an advert.", { mainView: "list", ownerOnly: true }),
];

/**
 * What needs a person, most urgent first. The one list for what "Orders that need you" says first, which reason it gives for an
 * order that has several, and the order of the groups on Online orders, under Sent. First what runs out today or on a date, then
 * parcels, then money, and last the sale nobody recorded: that one waits for nobody.
 */
export const URGENT = ["failed-deliveries", "questioned-payments", "parcels-not-moving", "came-back", "refunds-not-sent", "cash-owed", "sale-not-recorded"] as const;
/** Lower comes first. One that is not in the list comes after all that are. */
export const urgency = (key: string) => { const at = (URGENT as readonly string[]).indexOf(key); return at < 0 ? URGENT.length : at; };

const byKey = new Map(AGENTS.map(item => [item.key, item]));
export const agentInfo = (key: string) => byKey.get(key) ?? null;
export const isAgentKey = (key: string) => byKey.has(key);
export const agentsOf = (connection: Connection) => AGENTS.filter(item => item.homes.includes(connection));
/** The numbers a shop has not changed, or has set outside what is allowed. */
export function settingsOf(info: AgentInfo, stored: Record<string, unknown> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const one of info.settings ?? []) {
    const value = Number(stored?.[one.key]);
    out[one.key] = Number.isInteger(value) && value >= one.min && value <= one.max ? value : one.start;
  }
  return out;
}
