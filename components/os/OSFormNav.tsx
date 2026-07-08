"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useOSAccess } from "@/components/os/useOSAccess";
import {
  OS_MASTER_SECTIONS,
  OS_MODULES,
  canUseOSForm,
  osFormsForModule,
  recordRecentFormKey,
  type OSModuleKey,
} from "@/lib/os-platform";
import { useOSStore } from "@/lib/os-store";

type MenuEntry = { key: string; label: string; href: string; later?: boolean };

/**
 * ERP-style top form navigation for Satvaseekr OS.
 * Each module opens a compact menu of its operational forms; only implemented
 * forms are clickable, planned ones are visibly marked "Later".
 */
export function OSFormNav() {
  const store = useOSStore();
  const pathname = usePathname();
  const { functionAccess } = useOSAccess();
  const [openModule, setOpenModule] = useState<OSModuleKey | null>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setOpenModule(null);
  }, [pathname]);

  useEffect(() => {
    if (!openModule) return;
    const onPointerDown = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) setOpenModule(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenModule(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openModule]);

  const entriesForModule = (module: OSModuleKey): MenuEntry[] => {
    if (module === "master") {
      return OS_MASTER_SECTIONS
        .filter((section) => section.requiredFunctions.some((key) => functionAccess.includes(key)))
        .map((section) => ({ key: section.key, label: section.label, href: section.href, later: section.status === "later" }));
    }
    return osFormsForModule(module)
      .filter((form) => canUseOSForm(form, functionAccess))
      .map((form) => ({ key: form.key, label: form.label, href: form.href, later: form.status === "later" }));
  };

  const modules = OS_MODULES
    .map((module) => ({ ...module, entries: entriesForModule(module.key) }))
    .filter((module) => module.entries.some((entry) => !entry.later));

  if (!modules.length) return null;

  return (
    <nav ref={navRef} aria-label="Satvaseekr OS forms" className="border-b border-border/70 bg-paper/95 px-4 backdrop-blur md:px-8">
      <div className="safe-scroll mx-auto flex max-w-5xl items-center gap-0.5 overflow-x-auto">
        {modules.map((module) => {
          const open = openModule === module.key;
          return (
            <div key={module.key} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setOpenModule(open ? null : module.key)}
                aria-expanded={open}
                className={`flex items-center gap-1 px-3 py-2.5 text-sm font-semibold transition-colors ${open ? "text-sageDark" : "text-ink/75 hover:text-ink"}`}
              >
                {module.label}
                <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180 text-sageDark" : "text-muted"}`} />
              </button>
              {open && (
                <div className="absolute left-0 top-full z-40 mt-0.5 min-w-56 rounded-xl bg-card py-1.5 shadow-md ring-1 ring-border/80">
                  {module.entries.map((entry) => entry.later ? (
                    <span key={entry.key} className="flex cursor-default items-center justify-between px-3.5 py-2 text-sm font-medium text-muted/70">
                      {entry.label}
                      <span className="ml-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted/60">Later</span>
                    </span>
                  ) : (
                    <Link
                      key={entry.key}
                      href={entry.href}
                      onClick={() => { recordRecentFormKey(store.activeUser.id, entry.key); setOpenModule(null); }}
                      className="block px-3.5 py-2 text-sm font-medium text-ink hover:bg-sageSoft"
                    >
                      {entry.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
