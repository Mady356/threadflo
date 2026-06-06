"use client";

import Link from "next/link";
import { HubHeader } from "@/components/HubHeader";
import { OSCard, Pill } from "@/components/OSCard";
import { usePhase } from "@/lib/phase-context";
import { PHASES, type ChecklistItem } from "@/src/config/phases";

function ChecklistSection({ title, items }: { title: string; items: ChecklistItem[] }) {
  const grouped = {
    workflow: items.filter((i) => i.category === "workflow"),
    test_data: items.filter((i) => i.category === "test_data"),
    validation: items.filter((i) => i.category === "validation"),
    gap: items.filter((i) => i.category === "gap"),
    fallback: items.filter((i) => i.category === "fallback"),
    policy: items.filter((i) => i.category === "policy"),
  };

  const labels: Record<string, string> = {
    workflow: "Required workflows",
    test_data: "Required test data",
    validation: "Required validations",
    gap: "Known gaps",
    fallback: "Manual fallback process",
    policy: "Policy & cutover",
  };

  return (
    <div className="space-y-6">
      {Object.entries(grouped).map(([key, group]) =>
        group.length > 0 ? (
          <section key={key}>
            <h3 className="mb-2 text-sm font-black uppercase text-ink/55">{labels[key]}</h3>
            <ul className="space-y-2">
              {group.map((item) => (
                <li key={item.id} className="flex items-start gap-3 rounded-lg bg-white p-3 ring-1 ring-ink/10">
                  <StatusDot status={item.status} />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-ink">
                      {item.label}
                      {item.required && <span className="ml-1 text-red-600">*</span>}
                    </p>
                    {item.description && <p className="mt-0.5 text-xs text-ink/55">{item.description}</p>}
                  </div>
                  <Pill>{item.status.replace("_", " ")}</Pill>
                </li>
              ))}
            </ul>
          </section>
        ) : null
      )}
    </div>
  );
}

function StatusDot({ status }: { status: ChecklistItem["status"] }) {
  const colors = {
    pending: "bg-stone-300",
    in_progress: "bg-amber-400",
    done: "bg-emerald-500",
    not_applicable: "bg-stone-200",
  };
  return <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${colors[status]}`} />;
}

export default function PhaseReadinessPage() {
  const { config, effectivePhase, envPhase } = usePhase();
  const checklist = config.pilotReadinessChecklist;
  const required = checklist.filter((c) => c.required);
  const done = required.filter((c) => c.status === "done").length;
  const readinessPct = required.length ? Math.round((done / required.length) * 100) : 0;

  return (
    <div>
      <HubHeader
        title="Phase Readiness Checklist"
        subtitle={`Pilot readiness for ${config.name}. Deploy env: ${envPhase}. Effective view: ${effectivePhase}.`}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <OSCard title={`${readinessPct}%`} subtitle="Required items complete" />
        <OSCard title={String(required.length)} subtitle="Required checklist items" />
        <OSCard title={String(config.requiredWorkflows.length)} subtitle="Success workflows for this phase" />
      </div>

      <section className="mb-8 rounded-lg bg-white p-4 ring-1 ring-ink/10">
        <h2 className="text-lg font-black text-ink">Success workflows</h2>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink/70">
          {config.requiredWorkflows.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ol>
      </section>

      <ChecklistSection title="Checklist" items={checklist} />

      <section className="mt-8 rounded-lg border border-dashed border-peacock/30 bg-peacock/5 p-4">
        <h3 className="font-black text-ink">Rollback</h3>
        <p className="mt-2 text-sm text-ink/65">
          To roll back, set <code className="rounded bg-white px-1">NEXT_PUBLIC_SATVASEEKR_PHASE</code> to{" "}
          <code className="rounded bg-white px-1">internal</code> or the previous phase and redeploy.
          See <Link href="/settings" className="font-semibold text-peacock underline">Settings</Link> or{" "}
          <code className="rounded bg-white px-1">docs/PHASED_DEPLOYMENT.md</code>.
        </p>
      </section>
    </div>
  );
}
