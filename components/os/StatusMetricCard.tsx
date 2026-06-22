export function StatusMetricCard({ label, value, tone = "neutral", inverse = false }: { label: string; value: string | number; tone?: string; inverse?: boolean }) {
  const color = tone === "danger" ? "text-urgent" : tone === "warning" ? "text-ink" : tone === "success" ? "text-sageDark" : tone === "active" ? "text-muted" : inverse ? "text-white" : "text-ink";
  return <div className={`${inverse ? "bg-white/5" : "rounded-2xl bg-white ring-1 ring-border"} p-4`}><p className={`text-2xl font-black ${color}`}>{value}</p><p className={`mt-1 text-xs font-bold ${inverse ? "text-white/65" : "text-ink/55"}`}>{label}</p></div>;
}
