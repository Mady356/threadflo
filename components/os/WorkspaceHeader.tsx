import type { LucideIcon } from "lucide-react";

type Metric = { label: string; value: string | number; tone?: "neutral" | "active" | "success" | "warning" | "danger" };

export function WorkspaceHeader({ title, purpose, icon: Icon, metrics = [], action }: { title: string; purpose: string; icon: LucideIcon; metrics?: Metric[]; action?: React.ReactNode }) {
  void title;
  void purpose;
  void Icon;
  void metrics;
  if (!action) return null;
  return <div className="mb-4 flex justify-end">{action}</div>;
}
