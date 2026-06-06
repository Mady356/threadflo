import type { JobStage, ProductStatus } from "@/lib/types";

const tones: Record<string, string> = {
  discover: "bg-white text-ink ring-ink/10",
  saved: "bg-peacock/10 text-peacock ring-peacock/20",
  sample_requested: "bg-marigold/15 text-amber-800 ring-marigold/30",
  ordered: "bg-lotus/10 text-lotus ring-lotus/20",
  in_production: "bg-clay/10 text-clay ring-clay/20",
  in_stock: "bg-leaf/10 text-leaf ring-leaf/20",
  sold: "bg-ink text-white ring-ink",
  dead_stock: "bg-stone-200 text-stone-700 ring-stone-300",
  design: "bg-white text-ink ring-ink/10",
  dyer: "bg-peacock/10 text-peacock ring-peacock/20",
  karigar: "bg-lotus/10 text-lotus ring-lotus/20",
  tailor: "bg-marigold/15 text-amber-800 ring-marigold/30",
  finishing: "bg-clay/10 text-clay ring-clay/20",
  completed: "bg-leaf/10 text-leaf ring-leaf/20"
};

export function StageBadge({ value }: { value: ProductStatus | JobStage | string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${tones[value] ?? tones.discover}`}>
      {value.replaceAll("_", " ")}
    </span>
  );
}
