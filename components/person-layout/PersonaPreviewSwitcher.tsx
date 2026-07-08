"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useOSStore } from "@/lib/os-store";

const previewOptions = [
  { key: "owner", label: "Owner", userId: "u-owner", route: "/purchase" },
  { key: "salesperson", label: "Salesperson", userId: "u-sales", route: "/sales" },
  { key: "worker", label: "Worker", userId: "u-warehouse", route: "/my-work" },
];

export function PersonaPreviewSwitcher() {
  const router = useRouter();
  const store = useOSStore();
  const [open, setOpen] = useState(false);
  const enabled = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_ENABLE_PERSONA_PREVIEW === "true";

  const activeOption = useMemo(() => {
    return previewOptions.find((option) => option.userId === store.activeUserId)
      || previewOptions.find((option) => option.key === store.activeUser.role)
      || previewOptions[0];
  }, [store.activeUser.role, store.activeUserId]);

  if (!enabled) return null;

  const selectOption = (option: (typeof previewOptions)[number]) => {
    store.switchActiveUser(option.userId);
    setOpen(false);
    router.push(option.route);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-9 items-center gap-2 rounded-xl bg-card px-3 text-xs font-semibold text-ink ring-1 ring-border/70 hover:bg-surface"
        aria-expanded={open}
        aria-label="Switch preview persona"
      >
        {activeOption.label}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-2 w-40 rounded-xl bg-card p-1 shadow-[0_6px_18px_rgba(33,30,25,0.08)] ring-1 ring-border/80">
          {previewOptions.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => selectOption(option)}
              className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-semibold ${
                activeOption.key === option.key ? "bg-sageSoft text-sageDark" : "text-ink hover:bg-surface"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
