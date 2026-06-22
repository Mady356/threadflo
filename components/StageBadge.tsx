import type { JobStage, ProductStatus } from "@/lib/types";

const tones: Record<string, string> = {
  discover: "bg-white text-ink ring-border",
  saved: "bg-sageSoft text-sageDark ring-sageSoft",
  sample_requested: "bg-brassSoft text-brass ring-brassSoft",
  ordered: "bg-urgentSoft text-urgent ring-urgentSoft",
  in_production: "bg-surface text-ink ring-border",
  in_stock: "bg-sageSoft text-sageDark ring-sageSoft",
  sold: "bg-ink text-white ring-ink",
  dead_stock: "bg-stone-200 text-stone-700 ring-stone-300",
  design: "bg-white text-ink ring-border",
  dyer: "bg-surface text-ink ring-border",
  karigar: "bg-surface text-ink ring-border",
  tailor: "bg-surface text-ink ring-border",
  finishing: "bg-surface text-ink ring-border",
  completed: "bg-sageSoft text-sageDark ring-sageSoft"
};

export function StageBadge({ value }: { value: ProductStatus | JobStage | string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${tones[value] ?? tones.discover}`}>
      {value.replaceAll("_", " ")}
    </span>
  );
}
