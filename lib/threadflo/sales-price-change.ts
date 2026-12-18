const rupees = (value: number) => "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/**
 * Told to an employee whose cart still carries a price that is no longer the catalogue price
 * (usually because the owner changed it while the cart was open). Nothing is issued.
 */
export function priceChangedMessage(name: string, current: number, inCart: number) {
  return `The price of ${name} is now ${rupees(current)}, but this cart has ${rupees(inCart)}. ` +
    "Nothing was issued. Update the item to the current price, or ask a manager to approve the cart price.";
}

/**
 * Told to an owner or manager whose cart still carries an automatic catalogue
 * price that changed while the cart was open (owner decision, 18 Dec 2026:
 * warn, allow override). Nothing is issued; Edit item price keeps the cart
 * price as a deliberate override, and the next confirm accepts it.
 */
export function priceChangedOverrideMessage(name: string, current: number, inCart: number) {
  return `The price of ${name} is now ${rupees(current)}, but this cart has ${rupees(inCart)}. ` +
    `Nothing was issued. Update the item to the current price, or use Edit item price to keep ${rupees(inCart)}.`;
}

/** An automatic catalogue price (not a negotiated, edited or Sales Order price) that no longer matches. */
export function staleCataloguePrice(
  line: { priceBinding?: unknown; priceOverridden?: unknown; sourceSalesOrderId?: unknown; rate?: unknown },
  current: number | null | undefined,
  cash: (value: number) => number,
) {
  return current != null && line.priceBinding === "catalogue" && line.priceOverridden !== true &&
    !line.sourceSalesOrderId && cash(Number(current)) !== cash(Number(line.rate));
}
