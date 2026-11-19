"use client";
import Link from "next/link";
export function SalesNavigator({
  active,
  sellHref = "/sales",
  ordersHref = "/sales/orders",
  onOrders,
}: {
  active: "sell" | "orders";
  sellHref?: string;
  ordersHref?: string;
  onOrders?: () => void;
}) {
  return (
    <nav className="final-sales-tabs" aria-label="Sales sections">
      <Link
        href={sellHref}
        aria-current={active === "sell" ? "page" : undefined}
      >
        Sell
      </Link>
      {onOrders ? (
        <button
          aria-current={active === "orders" ? "page" : undefined}
          onClick={onOrders}
        >
          Orders
        </button>
      ) : (
        <Link
          href={ordersHref}
          aria-current={active === "orders" ? "page" : undefined}
        >
          Orders
        </Link>
      )}
    </nav>
  );
}
