"use client";

import { usePathname, useRouter } from "next/navigation";
import { useSatvaseekrWorkspace, type SatvaseekrWorkspace } from "@/lib/owner-workspace";

export function OwnerWorkspaceSwitch() {
  const router = useRouter();
  const pathname = usePathname();
  const { workspace, setWorkspace, hydrated } = useSatvaseekrWorkspace(pathname);

  const select = (next: SatvaseekrWorkspace) => {
    setWorkspace(next);
    router.push(next === "owner" ? "/owner" : "/my-work");
  };

  if (!hydrated) {
    return (
      <div className="inline-flex h-8 w-[148px] items-center rounded-xl border border-border/70 bg-card p-0.5" />
    );
  }

  return (
    <div className="inline-flex items-center rounded-xl border border-border/70 bg-card p-0.5" aria-label="Workspace">
      {([
        { value: "worker" as const, label: "Worker" },
        { value: "owner" as const, label: "Owner" },
      ]).map((entry) => {
        const active = workspace === entry.value;
        return (
          <button
            key={entry.value}
            type="button"
            aria-pressed={active}
            onClick={() => select(entry.value)}
            className={`inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-semibold transition ${
              active ? "bg-sageSoft text-sageDark" : "text-muted hover:bg-surface hover:text-ink"
            }`}
          >
            {entry.label}
          </button>
        );
      })}
    </div>
  );
}
