"use client";
import { SalesCustomer } from "../sales/SalesCustomer";
import { Button } from "../ui";
export type RetailCustomer = {
  id: string;
  name: string;
  phone: string;
  verificationId?: string;
  context: "verified" | "staff";
  consent?: {
    commandId?: string;
    allowed: boolean;
    wording: string;
    scope: string;
    at: string;
  };
};
/** Historical name retained for imports. No separate customer authentication. */
export function CustomerSignIn({
  entity,
  onSelect,
  onWalkIn,
}: {
  entity: string;
  onSelect: (c: RetailCustomer) => void;
  onWalkIn: () => void;
}) {
  return (
    <>
      <SalesCustomer
        entity={entity}
        select={(customer) =>
          onSelect({
            ...customer,
            phone: customer.phone || "",
            context: "staff",
          })
        }
      />
      <Button onClick={onWalkIn}>Continue as a walk-in</Button>
    </>
  );
}
