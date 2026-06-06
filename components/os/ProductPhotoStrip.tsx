import { EvidenceMediaCard } from "@/components/os/EvidenceMediaCard";
export function ProductPhotoStrip({ media, onAdd }: { media: any[]; onAdd?: () => void }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{media.map((m) => <EvidenceMediaCard key={m.id} media={m}/>) }<button onClick={onAdd} className="min-h-40 rounded-lg border border-dashed border-ink/20 bg-white/60 p-4 text-sm font-black text-ink/60">Add photo / evidence</button></div>;
}
