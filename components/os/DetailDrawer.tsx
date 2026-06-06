import { X } from "lucide-react";
export function DetailDrawer({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: React.ReactNode }) {
  if (!open) return null;
  return <div className="fixed inset-0 z-50 bg-ink/30"><aside className="ml-auto h-full w-full max-w-xl overflow-y-auto bg-[#fbfaf7] p-4 shadow-soft"><div className="mb-4 flex items-center justify-between"><h3 className="text-xl font-black">{title}</h3><button onClick={onClose} className="rounded-md bg-white p-2 ring-1 ring-ink/10"><X size={18}/></button></div>{children}</aside></div>;
}
