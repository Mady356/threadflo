"use client";

import { Check, Heart, RotateCcw, Send, ShoppingBag, ThumbsDown, X } from "lucide-react";
import type { InteractionType } from "@/lib/types";

const retailActions: { label: string; value: InteractionType; icon: React.ElementType }[] = [
  { label: "Shown", value: "shown", icon: Send },
  { label: "Liked", value: "liked", icon: Heart },
  { label: "Rejected", value: "rejected", icon: ThumbsDown },
  { label: "Similar", value: "asked_similar", icon: RotateCcw },
  { label: "Sold", value: "sold", icon: ShoppingBag }
];

export function DiscoverActions({ onAction }: { onAction: (action: "ignore" | "save" | "sample" | "order") => void }) {
  const actions = [
    { label: "Ignore", action: "ignore" as const, icon: X, className: "bg-white text-ink ring-ink/10" },
    { label: "Save", action: "save" as const, icon: Heart, className: "bg-peacock text-white" },
    { label: "Sample", action: "sample" as const, icon: Check, className: "bg-marigold text-ink" },
    { label: "Order", action: "order" as const, icon: ShoppingBag, className: "bg-ink text-white" }
  ];
  return (
    <div className="grid grid-cols-4 gap-2">
      {actions.map(({ label, action, icon: Icon, className }) => (
        <button key={action} onClick={() => onAction(action)} className={`flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-semibold shadow-sm ring-1 ${className}`} title={label}>
          <Icon size={16} />
          <span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}

export function RetailActions({ onAction }: { onAction: (action: InteractionType) => void }) {
  return (
    <div className="grid grid-cols-5 gap-2">
      {retailActions.map(({ label, value, icon: Icon }) => (
        <button key={value} onClick={() => onAction(value)} className="flex min-h-11 items-center justify-center rounded-md bg-white text-ink shadow-sm ring-1 ring-ink/10 transition hover:bg-peacock hover:text-white" title={label}>
          <Icon size={18} />
        </button>
      ))}
    </div>
  );
}
