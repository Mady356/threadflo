"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, ChevronDown, ClipboardList, Plus, Search, X } from "lucide-react";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { useOSStore } from "@/lib/os-store";
import { operationalForms, type OperationalFormDefinition, type OperationalFormKey } from "@/lib/operational-form-registry";
import type { WorkModule } from "@/lib/work-items";

const SHORTCUT_STORAGE_PREFIX = "satvaseekr-worker-form-shortcuts";
const RECENT_STORAGE_PREFIX = "satvaseekr-worker-recent-forms";

const REAL_FORM_KEYS: OperationalFormKey[] = [
  "purchase_entry",
  "supplier_invoice_upload",
  "invoice_review",
  "supplier_item_mapping",
  "product_intake",
  "purchase_return",
  "inward_stock",
  "godown_transfer",
  "physical_stock_verification",
  "stock_adjustment",
  "job_issue",
  "job_receive",
  "qc_check",
  "correction_rework",
  "finished_good_creation",
];

const DEFAULT_SHORTCUTS: OperationalFormKey[] = ["purchase_entry", "product_intake", "job_issue", "job_receive", "godown_transfer"];

const MENU_MODULES: Array<{ module: WorkModule; label: string }> = [
  { module: "purchase", label: "Purchase" },
  { module: "inventory", label: "Inventory" },
  { module: "production", label: "Production" },
];

const FORM_LIBRARY = REAL_FORM_KEYS
  .map((key) => operationalForms.find((form) => form.form_key === key))
  .filter(Boolean) as OperationalFormDefinition[];

function storageKey(prefix: string, userId: string) {
  return `${prefix}:${userId}`;
}

function readStoredKeys(prefix: string, userId: string, fallback: OperationalFormKey[]) {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey(prefix, userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as OperationalFormKey[];
    const validKeys = new Set(FORM_LIBRARY.map((form) => form.form_key));
    return parsed.filter((key) => validKeys.has(key));
  } catch {
    return fallback;
  }
}

function writeStoredKeys(prefix: string, userId: string, keys: OperationalFormKey[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(prefix, userId), JSON.stringify(keys));
}

function FormMenuButton({
  module,
  label,
  forms,
  activeMenu,
  setActiveMenu,
  onOpenForm,
}: {
  module: WorkModule;
  label: string;
  forms: OperationalFormDefinition[];
  activeMenu: WorkModule | null;
  setActiveMenu: (module: WorkModule | null) => void;
  onOpenForm: (form: OperationalFormDefinition) => void;
}) {
  const open = activeMenu === module;

  return (
    <div className="relative" onMouseEnter={() => setActiveMenu(module)} onMouseLeave={() => setActiveMenu(null)}>
      <button
        type="button"
        onClick={() => setActiveMenu(open ? null : module)}
        className="inline-flex h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface"
        aria-expanded={open}
      >
        {label}
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-2 w-64 rounded-xl bg-card p-1 shadow-[0_6px_18px_rgba(33,30,25,0.08)] ring-1 ring-border/80">
          {forms.map((form) => (
            <button
              key={form.form_key}
              type="button"
              onClick={() => onOpenForm(form)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-ink hover:bg-sageSoft"
            >
              <ClipboardList size={14} className="text-sageDark" />
              {form.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AddFormsPanel({
  open,
  forms,
  shortcutKeys,
  onClose,
  onChange,
}: {
  open: boolean;
  forms: OperationalFormDefinition[];
  shortcutKeys: OperationalFormKey[];
  onClose: () => void;
  onChange: (keys: OperationalFormKey[]) => void;
}) {
  if (!open) return null;

  const shortcutSet = new Set(shortcutKeys);

  const toggleShortcut = (key: OperationalFormKey) => {
    onChange(shortcutSet.has(key) ? shortcutKeys.filter((item) => item !== key) : [...shortcutKeys, key]);
  };

  return (
    <div className="fixed inset-0 z-50 bg-ink/15">
      <aside className="ml-auto flex h-full w-full max-w-sm flex-col bg-paper ring-1 ring-border">
        <header className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Add forms</h2>
            <p className="text-xs font-medium text-muted">Choose compact shortcuts for this workspace.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-xl bg-card text-ink ring-1 ring-border/70">
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4">
          {MENU_MODULES.map(({ module, label }) => {
            const moduleForms = forms.filter((form) => form.module === module);
            if (!moduleForms.length) return null;
            return (
              <section key={module} className="mb-5">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted">{label}</h3>
                <div className="grid gap-2">
                  {moduleForms.map((form) => {
                    const added = shortcutSet.has(form.form_key);
                    return (
                      <button
                        key={form.form_key}
                        type="button"
                        onClick={() => toggleShortcut(form.form_key)}
                        className="flex min-h-10 items-center justify-between gap-3 rounded-xl bg-card px-3 text-left text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-sageSoft"
                      >
                        {form.label}
                        <span className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs ${added ? "bg-sage text-white" : "bg-surface text-muted"}`}>
                          {added && <Check size={13} />}
                          {added ? "Added" : "Add"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

export function MyWorkWorkspace() {
  const router = useRouter();
  const store = useOSStore();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [addFormsOpen, setAddFormsOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<WorkModule | null>(null);
  const [shortcutKeys, setShortcutKeys] = useState<OperationalFormKey[]>(DEFAULT_SHORTCUTS);
  const [recentKeys, setRecentKeys] = useState<OperationalFormKey[]>([]);
  const [productQuery, setProductQuery] = useState("");

  const userId = store.activeUser.id;

  useEffect(() => {
    setShortcutKeys(readStoredKeys(SHORTCUT_STORAGE_PREFIX, userId, DEFAULT_SHORTCUTS));
    setRecentKeys(readStoredKeys(RECENT_STORAGE_PREFIX, userId, []));
  }, [userId]);

  const formsByKey = useMemo(() => new Map(FORM_LIBRARY.map((form) => [form.form_key, form])), []);
  const shortcutForms = shortcutKeys.map((key) => formsByKey.get(key)).filter(Boolean) as OperationalFormDefinition[];
  const recentForms = recentKeys.map((key) => formsByKey.get(key)).filter(Boolean) as OperationalFormDefinition[];

  const groupedForms = MENU_MODULES.map(({ module, label }) => ({
    module,
    label,
    forms: FORM_LIBRARY.filter((form) => form.module === module),
  }));

  const updateShortcutKeys = (keys: OperationalFormKey[]) => {
    setShortcutKeys(keys);
    writeStoredKeys(SHORTCUT_STORAGE_PREFIX, userId, keys);
  };

  const recordRecentForm = (form: OperationalFormDefinition) => {
    const next = [form.form_key, ...recentKeys.filter((key) => key !== form.form_key)].slice(0, 6);
    setRecentKeys(next);
    writeStoredKeys(RECENT_STORAGE_PREFIX, userId, next);
  };

  const openForm = (form: OperationalFormDefinition) => {
    recordRecentForm(form);
    setActiveMenu(null);
    setAddFormsOpen(false);
    router.push(form.href);
  };

  const productResults = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return [];
    return store.products
      .filter((product) => {
        const item = product.item_master_id ? store.itemMasters.find((candidate) => candidate.id === product.item_master_id) : null;
        const fields = [
          product.title,
          product.id,
          product.business_product_code,
          product.barcode_value,
          product.barcode,
          product.supplier_item_code,
          product.design_number,
          item?.business_item_code,
          item?.barcode,
          item?.supplier_item_code,
        ];
        return fields.some((value) => String(value || "").toLowerCase().includes(q));
      })
      .slice(0, 8);
  }, [productQuery, store.itemMasters, store.products]);

  const openProduct = (productId: string) => {
    router.push(`/products/${productId}?mode=os&context=inventory&source=search`);
  };

  return (
    <div className="grid gap-4">
      <section className="flex flex-wrap items-center gap-2">
        {groupedForms.map((group) => (
          <FormMenuButton key={group.module} {...group} activeMenu={activeMenu} setActiveMenu={setActiveMenu} onOpenForm={openForm} />
        ))}
        <button
          type="button"
          onClick={() => setAddFormsOpen(true)}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-sage px-3 text-sm font-semibold text-white hover:bg-sageDark"
        >
          <Plus size={15} />
          Add forms
        </button>
      </section>

      {shortcutForms.length > 0 && (
        <section className="flex flex-wrap gap-2">
          {shortcutForms.map((form) => (
            <button
              key={form.form_key}
              type="button"
              onClick={() => openForm(form)}
              className="inline-flex h-9 items-center rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-sageSoft"
            >
              {form.label}
            </button>
          ))}
        </section>
      )}

      <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={productQuery}
              onChange={(event) => setProductQuery(event.target.value)}
              placeholder="Search product name, product code, supplier item code or barcode..."
              className="min-h-11 w-full rounded-xl bg-sageSoft/60 pl-10 pr-3 text-sm font-medium text-ink outline-none ring-1 ring-transparent placeholder:text-muted focus:bg-card focus:ring-sage/40"
            />
          </label>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface"
          >
            <Camera size={16} />
            Scan
          </button>
        </div>

        {productQuery.trim() && (
          <div className="mt-3 overflow-hidden rounded-xl border border-border/70 bg-paper">
            {productResults.length ? (
              productResults.map((product) => {
                const version = store.getCurrentProductVersion(product.id);
                const item = product.item_master_id ? store.itemMasters.find((candidate) => candidate.id === product.item_master_id) : null;
                const code = product.business_product_code || product.barcode_value || product.barcode || item?.business_item_code || product.id;
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => openProduct(product.id)}
                    className="flex w-full items-center justify-between gap-3 border-b border-border/60 px-3 py-3 text-left last:border-b-0 hover:bg-sageSoft/70"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">{product.title}</span>
                      <span className="block truncate text-xs font-medium text-muted">
                        {code} · {version?.stage || product.status}
                      </span>
                    </span>
                    <span className="text-xs font-semibold text-sageDark">Open</span>
                  </button>
                );
              })
            ) : (
              <p className="px-3 py-3 text-sm font-medium text-muted">No Product Passport found.</p>
            )}
          </div>
        )}
      </section>

      {!productQuery.trim() && recentForms.length > 0 && (
        <section className="flex flex-wrap gap-2">
          {recentForms.map((form) => (
            <button
              key={form.form_key}
              type="button"
              onClick={() => openForm(form)}
              className="inline-flex h-9 items-center rounded-xl bg-surface px-3 text-sm font-medium text-muted ring-1 ring-border/70 hover:text-ink"
            >
              {form.label}
            </button>
          ))}
        </section>
      )}

      {!productQuery.trim() && recentForms.length === 0 && (
        <p className="px-1 text-sm font-medium text-muted">Search or scan a product, or choose a form above.</p>
      )}

      <AddFormsPanel open={addFormsOpen} forms={FORM_LIBRARY} shortcutKeys={shortcutKeys} onClose={() => setAddFormsOpen(false)} onChange={updateShortcutKeys} />
      <ProductCodeScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} />
    </div>
  );
}
