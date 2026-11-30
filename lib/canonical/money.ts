/** Authoritative money is integer minor units. Floating point is rejected. */
export type MoneyBasis = "gross" | "net" | "fee" | "tax" | "unknown";

export type Money = {
  minor: bigint;
  currency: string;
  exponent: number;
  basis: MoneyBasis;
};

const CURRENCY = /^[A-Z]{3}$/;
const INTEGER = /^-?\d+$/;
const DECIMAL = /^(-?\d+)(?:\.(\d+))?$/;

export function money(minor: bigint, currency: string, exponent: number, basis: MoneyBasis): Money {
  if (typeof minor !== "bigint") throw new Error("money_must_be_bigint");
  if (!CURRENCY.test(currency)) throw new Error("currency_invalid");
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) throw new Error("exponent_invalid");
  return { minor, currency, exponent, basis };
}

export function parseIntegerMinor(source: string, currency: string, exponent: number, basis: MoneyBasis): Money {
  if (typeof source !== "string" || !INTEGER.test(source)) throw new Error("minor_not_integer");
  return money(BigInt(source), currency, exponent, basis);
}

/** Parse a decimal string into minor units. "10.5" at exponent 2 is 1050. Excess scale fails. */
export function parseDecimalToMinor(source: string, currency: string, exponent: number, basis: MoneyBasis): Money {
  if (typeof source !== "string" || /[eE+]/.test(source) || !DECIMAL.test(source)) throw new Error("decimal_rejected");
  const match = DECIMAL.exec(source);
  if (!match) throw new Error("decimal_rejected");
  const whole = match[1];
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) throw new Error("scale_exceeded");
  const padded = fraction.padEnd(exponent, "0");
  const negative = whole.startsWith("-");
  const digits = `${whole.replace("-", "")}${padded}` || "0";
  const minor = BigInt(digits);
  return money(negative ? -minor : minor, currency, exponent, basis);
}

export function addMoney(left: Money, right: Money): Money {
  assertSameMoney(left, right);
  return { ...left, minor: left.minor + right.minor };
}

export function subtractMoney(left: Money, right: Money): Money {
  assertSameMoney(left, right);
  return { ...left, minor: left.minor - right.minor };
}

function assertSameMoney(left: Money, right: Money) {
  if (left.currency !== right.currency || left.exponent !== right.exponent || left.basis !== right.basis) {
    throw new Error("money_dimension_mismatch");
  }
}

export type Quantity = { amount: bigint; scale: number; unit: string };

export function quantity(amount: bigint, scale: number, unit: string): Quantity {
  if (typeof amount !== "bigint") throw new Error("quantity_must_be_bigint");
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) throw new Error("quantity_scale_invalid");
  if (!unit.trim()) throw new Error("quantity_unit_required");
  return { amount, scale, unit };
}
