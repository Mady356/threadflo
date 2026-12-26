import { gstStates } from "@/lib/tax/states";

/** First two digits of a PIN and the GST states they are used in. Wide on purpose where a postal circle crosses a border:
 * this catches a PIN typed for the wrong place, and the portal has the last word. */
const rows: [from: number, to: number, states: string][] = [
  [11, 11, "07"], [12, 13, "06"], [14, 15, "03 04"], [16, 16, "03 04 06"], [17, 17, "02"], [18, 19, "01 38"], [20, 28, "05 09"], [30, 34, "08"], [36, 39, "24 26"],
  [40, 44, "27 30"], [45, 48, "23"], [49, 49, "22"], [50, 53, "34 36 37"], [56, 59, "29"], [60, 66, "33 34"], [67, 69, "31 32 34"], [70, 74, "11 19 35"], [75, 77, "21"],
  [78, 78, "18"], [79, 79, "12 13 14 15 16 17 18"], [80, 85, "10 20"],
];
export const validPin = (pin: string) => /^[1-9]\d{5}$/.test(pin);
/** False only when the PIN is known to belong elsewhere. */
export function pinFits(pin: string, state: string) {
  const start = Number(pin.slice(0, 2)), row = rows.find(([from, to]) => start >= from && start <= to);
  return !!row && row[2].split(" ").includes(state);
}
/** The PIN at the end of an address someone typed, if there is one and it fits the state. */
export function pinIn(address: string, state: string) {
  const found = [...address.matchAll(/(?<!\d)([1-9]\d{2})[ -]?(\d{3})(?!\d)/g)].map((m) => m[1] + m[2]).filter((pin) => pinFits(pin, state));
  return found.at(-1) ?? "";
}
export const stateName = (code: string) => gstStates[code] ?? "";
