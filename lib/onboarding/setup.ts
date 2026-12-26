/** How a new business wants its existing stock brought in. A choice only: the team or a list import does the work. */
export const STOCK_CHOICES = [
  { value: "fresh", title: "Start fresh", detail: "Add items as you buy and bill." },
  { value: "lists", title: "Bring my lists", detail: "Items, suppliers and customers, from your old software or a sheet." },
  { value: "team", title: "Set up with the threadflo team", detail: "We load stock, balances and codes with you." },
] as const;
export const RECORDS_TODAY = [
  { value: "tally", label: "Tally" },
  { value: "vyapar", label: "Vyapar" },
  { value: "zoho", label: "Zoho Books" },
  { value: "other", label: "Other software" },
  { value: "excel", label: "Excel" },
  { value: "paper", label: "Paper" },
] as const;
export type StockChoice = (typeof STOCK_CHOICES)[number]["value"];
export type RecordsToday = (typeof RECORDS_TODAY)[number]["value"];
export type BusinessSetup = {
  stock_choice: StockChoice | null;
  records_today: RecordsToday | null;
  chosen_at: string | null;
  finished_at: string | null;
};

/** Returns the values to save, or what is wrong with them. Records are asked only when the team does the work. */
export function readStockChoice(body: { stockChoice?: unknown; recordsToday?: unknown }) {
  const choice = STOCK_CHOICES.find((item) => item.value === body.stockChoice)?.value;
  if (!choice) return { error: "Choose how to bring your items in." } as const;
  if (choice !== "team") return { choice, records: null } as const;
  const records = RECORDS_TODAY.find((item) => item.value === body.recordsToday)?.value;
  return records ? { choice, records } as const : { error: "Choose where your records are today." } as const;
}

/** What the founders read in the support list. No customer or supplier details. */
export const teamRequestText = (records: RecordsToday) =>
  `Set up with the threadflo team. Records today: ${RECORDS_TODAY.find((item) => item.value === records)!.label}.`;
