"use client";

import { useEffect, useMemo, useState } from "react";
import { Save, ShieldCheck } from "lucide-react";
import { FUNCTION_KEYS, type FunctionKey } from "@/lib/function-access";
import { operationalForms } from "@/lib/operational-form-registry";
import { formatHumanLabel } from "@/lib/os-format";
import type { EntityAccess, PersonProfile } from "@/lib/os-types";
import { canPersonViewField, getFunctionAccessForPerson, getNavigationForPerson } from "@/lib/person-layout";

const ROLE_PRESETS = ["owner", "admin", "manager", "purchase", "warehouse", "production_manager", "salesperson", "designer", "viewer"];
const SENSITIVE_FIELDS = ["supplier_cost", "purchase_rate", "karigar_rate", "worker_payment", "gross_margin", "net_margin", "supplier_payment", "customer_private_notes", "owner_notes", "internal_qc_photos", "accounting_ledger"];

export function PersonAccessPanel({
  person,
  access,
  canManage,
  onSave,
}: {
  person: PersonProfile;
  access?: EntityAccess | null;
  canManage: boolean;
  onSave: (input: { role_preset: string; department: string; function_access: FunctionKey[]; allowed_modules: string[]; field_visibility: Record<string, boolean>; search_enabled: boolean; scan_enabled: boolean }) => PersonProfile | null;
}) {
  const [rolePreset, setRolePreset] = useState(person.role_preset || person.role_label);
  const [department, setDepartment] = useState(person.department || "");
  const [functions, setFunctions] = useState<FunctionKey[]>([]);
  const [fieldVisibility, setFieldVisibility] = useState<Record<string, boolean>>(person.field_visibility || {});
  const [searchEnabled, setSearchEnabled] = useState(person.search_enabled ?? true);
  const [scanEnabled, setScanEnabled] = useState(person.scan_enabled ?? false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setRolePreset(person.role_preset || person.role_label);
    setDepartment(person.department || "");
    const permissions = access?.permissions || {};
    const values = new Set(getFunctionAccessForPerson(person, null));
    (person.function_access || []).forEach((key) => { if ((FUNCTION_KEYS as readonly string[]).includes(key)) values.add(key as FunctionKey); });
    Object.entries(permissions).forEach(([key, allowed]) => {
      if (!(FUNCTION_KEYS as readonly string[]).includes(key)) return;
      if (allowed) values.add(key as FunctionKey); else values.delete(key as FunctionKey);
    });
    setFunctions(Array.from(values));
    setFieldVisibility(person.field_visibility || {});
    setSearchEnabled(person.search_enabled ?? true);
    setScanEnabled(person.scan_enabled ?? false);
  }, [access, person]);

  const rolePreview = useMemo(() => ({ ...person, role_preset: rolePreset, role_label: rolePreset, department }), [department, person, rolePreset]);
  const allowedForms = operationalForms.filter((form) => !["invoice_upload", "supplier_invoice_upload"].includes(form.form_key) && form.allowed_functions.some((key) => functions.includes(key)));
  const allowedModules = Array.from(new Set(getNavigationForPerson(rolePreview, functions).map((item) => item.href.split("?")[0].split("/").filter(Boolean)[0]).filter(Boolean)));

  const chooseRolePreset = (value: string) => {
    setRolePreset(value);
    const preview = { ...person, role_preset: value, role_label: value, function_access: [], department: value === "warehouse" ? "inventory" : value === "production_manager" ? "production" : value === "salesperson" ? "sales" : value === "designer" ? "catalogue" : value };
    setDepartment(preview.department || "");
    setFunctions(getFunctionAccessForPerson(preview, null));
    setMessage("");
  };

  const toggleFunction = (key: FunctionKey) => setFunctions((current) => current.includes(key) ? current.filter((value) => value !== key) : [...current, key]);
  const save = () => {
    const result = onSave({ role_preset: rolePreset, department, function_access: functions, allowed_modules: allowedModules, field_visibility: fieldVisibility, search_enabled: searchEnabled, scan_enabled: scanEnabled });
    setMessage(result ? "Access and dashboard layout saved." : "Access could not be updated.");
  };

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
        <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-center gap-2"><ShieldCheck size={18} className="text-sage" /><div><h2 className="text-base font-semibold text-ink">Role preset and workspace</h2><p className="text-sm text-muted">The role is a starting preset. Function access below is authoritative.</p></div></div>{canManage && <button type="button" onClick={save} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white"><Save size={16} />Save access</button>}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold text-muted">Role preset<select disabled={!canManage} value={rolePreset} onChange={(event) => chooseRolePreset(event.target.value)} className="min-h-10 rounded-xl bg-surface px-3 text-sm text-ink ring-1 ring-border/70 disabled:opacity-70">{ROLE_PRESETS.map((role) => <option key={role} value={role}>{formatHumanLabel(role)}</option>)}</select></label>
          <label className="grid gap-1 text-xs font-semibold text-muted">Department<input disabled={!canManage} value={department} onChange={(event) => setDepartment(event.target.value)} className="min-h-10 rounded-xl bg-surface px-3 text-sm text-ink outline-none ring-1 ring-border/70 disabled:opacity-70" /></label>
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-sm text-ink"><label className="flex items-center gap-2"><input type="checkbox" disabled={!canManage} checked={searchEnabled} onChange={(event) => setSearchEnabled(event.target.checked)} />Search enabled</label><label className="flex items-center gap-2"><input type="checkbox" disabled={!canManage} checked={scanEnabled} onChange={(event) => setScanEnabled(event.target.checked)} />Scan enabled</label></div>
        {message && <p className="mt-3 rounded-xl bg-sageSoft px-3 py-2 text-sm font-medium text-sageDark">{message}</p>}
      </section>

      <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
        <h2 className="text-base font-semibold text-ink">Functions</h2><p className="mt-1 text-sm text-muted">Checked functions determine actions, forms, navigation, and work routing.</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{FUNCTION_KEYS.map((key) => <label key={key} className="flex min-h-10 items-center gap-2 rounded-xl bg-surface/60 px-3 text-sm text-ink ring-1 ring-border/60"><input type="checkbox" disabled={!canManage} checked={functions.includes(key)} onChange={() => toggleFunction(key)} /><span>{formatHumanLabel(key)}</span></label>)}</div>
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-2xl bg-card p-4 ring-1 ring-border/80"><h2 className="text-base font-semibold text-ink">Generated forms</h2>{allowedForms.length ? <div className="mt-3 grid gap-2">{allowedForms.map((form) => <div key={form.form_key} className="rounded-xl bg-surface/60 px-3 py-2 ring-1 ring-border/60"><p className="text-sm font-semibold text-ink">{form.label}</p><p className="text-xs text-muted">{form.description}</p></div>)}</div> : <p className="mt-3 text-sm text-muted">No operational forms are enabled.</p>}</div>
        <div className="rounded-2xl bg-card p-4 ring-1 ring-border/80"><h2 className="text-base font-semibold text-ink">Allowed modules</h2>{allowedModules.length ? <div className="mt-3 flex flex-wrap gap-2">{allowedModules.map((module) => <span key={module} className="rounded-full bg-sageSoft px-3 py-1.5 text-xs font-semibold text-sageDark">{formatHumanLabel(module)}</span>)}</div> : <p className="mt-3 text-sm text-muted">My Work only.</p>}</div>
      </section>

      <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80"><h2 className="text-base font-semibold text-ink">Sensitive field visibility</h2><p className="mt-1 text-sm text-muted">The dashboard preset protects sensitive fields. Owners can grant explicit exceptions.</p><div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{SENSITIVE_FIELDS.map((field) => { const visible = field in fieldVisibility ? fieldVisibility[field] : canPersonViewField(rolePreview, field); return <label key={field} className="flex min-h-10 items-center gap-2 rounded-xl bg-surface/60 px-3 text-sm text-ink ring-1 ring-border/60"><input type="checkbox" disabled={!canManage} checked={visible} onChange={(event) => setFieldVisibility((current) => ({ ...current, [field]: event.target.checked }))} /><span>{formatHumanLabel(field)}</span></label>; })}</div></section>
    </div>
  );
}
