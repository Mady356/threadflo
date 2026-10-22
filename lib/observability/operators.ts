export function operatorIds(raw = process.env.THREADFLO_OPERATOR_USER_IDS) {
  return new Set((raw || "").split(",").map((value) => value.trim()).filter(Boolean));
}

export function isOperator(userId: string | null | undefined, raw = process.env.THREADFLO_OPERATOR_USER_IDS) {
  return Boolean(userId && operatorIds(raw).has(userId));
}
