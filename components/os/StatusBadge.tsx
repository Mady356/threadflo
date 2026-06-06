import { formatStatusLabel, statusTone } from "@/lib/os-format";
const tones = {
  danger: "bg-urgent/10 text-urgent ring-urgent/20",
  warning: "bg-watch/20 text-ink ring-watch/40",
  active: "bg-seekr/15 text-ink ring-seekr/30",
  success: "bg-healthy/10 text-healthy ring-healthy/20",
  neutral: "bg-mist text-ink/65 ring-ink/10"
};
export function StatusBadge({ value }: { value?: string | null }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${tones[statusTone(value)]}`}>{formatStatusLabel(value)}</span>;
}
