import { formatStatusLabel, statusTone } from "@/lib/os-format";

const tones = {
  danger: "bg-urgentSoft text-urgent ring-urgentSoft",
  warning: "bg-brassSoft text-brass ring-brassSoft",
  active: "bg-surface text-ink ring-border",
  success: "bg-sageSoft text-sageDark ring-sageSoft",
  neutral: "bg-surface text-muted ring-border"
};

export function StatusBadge({ value }: { value?: string | null }) {
  const rawValue = String(value || "").toLowerCase();
  const toneClass = /sold/.test(rawValue) ? "bg-ink text-white ring-ink" : tones[statusTone(value)];

  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${toneClass}`}>
      {formatStatusLabel(value)}
    </span>
  );
}
