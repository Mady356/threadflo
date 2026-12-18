const rupees = (value: number) => "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/**
 * Told to an employee whose cart still carries a price that is no longer the catalogue price
 * (usually because the owner changed it while the cart was open). Nothing is issued.
 */
export function priceChangedMessage(name: string, current: number, inCart: number) {
  return `The price of ${name} is now ${rupees(current)}, but this cart has ${rupees(inCart)}. ` +
    "Nothing was issued. Update the item to the current price, or ask a manager to approve the cart price.";
}
