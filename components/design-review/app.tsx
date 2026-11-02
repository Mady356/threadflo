"use client";
import { useState } from "react";
import { Factory, LayoutGrid, Receipt, ShoppingBag, X } from "lucide-react";
import { ReviewProvider, useReview } from "./store";
import { PurchaseModule } from "./purchase";
import { ProductionModule } from "./production";
import { SalesModule } from "./sales";
import { MoreModule } from "./masters";
import { BridgeReview } from "./bridge";
import "./review.css";
function Workspace() {
  const { view, go, error, clearError } = useReview();
  const [wide, setWide] = useState(false);
  const names = ["Purchase", "Production", "Sales", "More"] as const,
    icons = [ShoppingBag, Factory, Receipt, LayoutGrid];
  const bridge = view.module === "Bridge";
  return (
    <div
      className={`rv-root ${bridge ? "rv-desktop" : ""} ${wide ? "rv-wide" : ""}`}
      data-review-screen={`${view.module}-${view.screen}`}
    >
      <div className="rv-review-tools">
        <span>LOCAL DESIGN REVIEW</span>
        <button onClick={() => setWide(!wide)}>
          {wide ? "Phone layout" : "Wide layout"}
        </button>
      </div>
      {error && (
        <div className="rv-error" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={clearError}>
            <X size={16} />
          </button>
        </div>
      )}
      <div className="rv-module">
        {view.module === "Purchase" ? (
          <PurchaseModule />
        ) : view.module === "Production" ? (
          <ProductionModule />
        ) : view.module === "Sales" ? (
          <SalesModule />
        ) : view.module === "More" ? (
          <MoreModule />
        ) : (
          <BridgeReview />
        )}
      </div>
      {!bridge && (
        <nav className="rv-nav" aria-label="Main navigation">
          {names.map((name, i) => {
            const Icon = icons[i];
            return (
              <button
                key={name}
                aria-current={name === view.module ? "page" : undefined}
                onClick={() => go({ module: name, screen: "home" })}
              >
                <Icon />
                <span>{name}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
export function DesignReview() {
  return (
    <ReviewProvider>
      <Workspace />
    </ReviewProvider>
  );
}
