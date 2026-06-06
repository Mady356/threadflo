import { Camera, FileText, Mic, Video } from "lucide-react";
import { formatStatusLabel } from "@/lib/os-format";
const icons = { image: Camera, video: Video, voice: Mic, pdf: FileText, document: FileText };
export function EvidenceMediaCard({ media }: { media: { media_type: keyof typeof icons; purpose: string; notes?: string | null; uploaded_at?: string } }) {
  const Icon = icons[media.media_type] ?? Camera;
  return <article className="rounded-lg bg-white p-3 shadow-sm ring-1 ring-ink/10"><div className="flex aspect-[4/3] items-center justify-center rounded-md bg-mist"><Icon size={34} className="text-peacock"/></div><p className="mt-3 font-black">{formatStatusLabel(media.purpose)}</p><p className="text-sm text-ink/60">{media.notes || "Evidence attached"}</p></article>;
}
