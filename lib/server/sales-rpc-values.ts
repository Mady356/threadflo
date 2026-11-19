/** PostgREST accepts JSON directly; node-postgres treats JS arrays as SQL
 * arrays. Encode this RPC's jsonb parameter explicitly in the local adapter. */
export function salesRpcValues(
  name: string,
  parameters: Record<string, unknown>,
) {
  return Object.entries(parameters).map(([key, value]) =>
    name === "sales_refund_payment_command" && key === "p_payments"
      ? JSON.stringify(value)
      : value,
  );
}
