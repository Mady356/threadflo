"use client";
import { useEffect, useState } from "react";
import { customerUUID } from "@/lib/threadflo/customer-master";
import { readCustomerAccount } from "@/lib/threadflo/sales-customer-account";
import { money } from "../ui";
import "./customer-account-peek.css";

/** Canonical native 2487:10966: contextual customer due, never a cart charge.
 * One scoped summary read, not a waterfall across the catalogue cards. */
export function CustomerAccountPeek({
  entity,
  customer,
  disabled,
  onOpen,
}: {
  entity: string;
  customer: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  const [value, setValue] = useState<{ scope: string; due: number } | null>(
      null,
    ),
    [error, setError] = useState("");
  const scope = `${entity}:${customer}`;
  useEffect(() => {
    setValue(null);
    setError("");
    if (!customerUUID.test(entity) || !customerUUID.test(customer)) return;
    const controller = new AbortController();
    void fetch(
      `/api/workspace/party-account?${new URLSearchParams({ entity, party: customer, kind: "customer", summary: "1" })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Customer balance unavailable.");
        const account = readCustomerAccount(body, customer, 0);
        if (!controller.signal.aborted)
          setValue({ scope, due: account.summary.balanceDue });
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError((reason as Error).message);
      });
    return () => controller.abort();
  }, [entity, customer, scope]);
  if (error)
    return (
      <p className="tf-customer-account-peek-unavailable" role="status">
        Customer balance unavailable · open Customer Master to retry. The
        current sale is unchanged.
      </p>
    );
  if (value?.scope !== scope || value.due <= 0) return null;
  return (
    <button
      type="button"
      disabled={disabled}
      className="tf-customer-account-peek"
      onClick={onOpen}
      data-figma-node="2487:10966"
    >
      <strong>{money(value.due)} outstanding</strong>
      <span>View account ›</span>
    </button>
  );
}
