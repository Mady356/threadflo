/**
 * Sell: who the sale is for, at the top right (Figma, page 90, section SH2, chosen by Maadhavan on 1 Jan 2027).
 * The row under the tabs goes. One button shows "Walk-in" or the customer's name and opens a short list: the customer,
 * a new sale, and Draft Sales. A sale with nobody chosen is still a walk-in, so nobody has to pick it.
 * NEXT_PUBLIC_THREADFLO_SELL_HEADER is read when the app is built:
 *   1               on
 *   anything else   off (the default). Sell keeps its row under the tabs and its "New sale" button.
 */
export const sellHeaderOn = (setting = process.env.NEXT_PUBLIC_THREADFLO_SELL_HEADER) => setting === "1";

export type SellHeaderDo = "current" | "choose" | "details" | "another" | "new" | "drafts";
export type SellHeaderRow = { do: SellHeaderDo; label: string; note?: string; mark: "✓" | "›" | "+" } | "line";
/** The name on the button: the customer's, or "Walk-in". */
export const sellHeaderName = (customer: string) => customer.trim() || "Walk-in";
/**
 * The list the button opens. `customer` is the name on the sale, empty for a walk-in. Draft Sales shows only when there
 * are drafts, as its button did.
 */
export function sellHeaderRows(customer: string, drafts: number | null): SellHeaderRow[] {
  const name = customer.trim(), count = typeof drafts === "number" && Number.isFinite(drafts) && drafts > 0 ? Math.floor(drafts) : 0;
  const last: SellHeaderRow[] = count ? [{ do: "drafts", label: `Draft Sales (${count.toLocaleString("en-IN")})`, mark: "›" }] : [];
  return name
    ? [{ do: "current", label: name, mark: "✓" }, { do: "details", label: "Customer details", mark: "›" }, { do: "another", label: "Choose another customer", note: "Starts a new sale. This one is kept as a draft.", mark: "›" }, "line", { do: "new", label: "New sale", note: "For a walk-in. This one is kept as a draft.", mark: "+" }, ...last]
    : [{ do: "current", label: "Walk-in", mark: "✓" }, { do: "choose", label: "Choose a customer", mark: "›" }, "line", { do: "new", label: "New sale", mark: "+" }, ...last];
}
