const colorMap: Record<string, string> = {
  "Rani pink": "#b64775",
  "Peacock teal": "#106b73",
  "Ivory gold": "#d7b56d",
  "Sindoor red": "#a85143",
  "Mehendi green": "#3c7a57",
  "Midnight indigo": "#243b63",
  "Lotus mauve": "#8d5a7b"
};

export function TextileVisual({ title, color, category }: { title: string; color: string; category: string }) {
  const base = colorMap[color] ?? "#106b73";
  return (
    <div
      aria-label={title}
      role="img"
      className="absolute inset-0 overflow-hidden"
      style={{
        background:
          `radial-gradient(circle at 25% 20%, rgba(255,255,255,0.28) 0 8%, transparent 9%),` +
          `radial-gradient(circle at 70% 30%, rgba(215,154,43,0.52) 0 6%, transparent 7%),` +
          `linear-gradient(135deg, ${base}, #1f2633)`
      }}
    >
      <div className="absolute inset-0 opacity-45" style={{ backgroundImage: "repeating-linear-gradient(90deg, transparent 0 18px, rgba(255,255,255,0.35) 19px 21px), repeating-linear-gradient(0deg, transparent 0 28px, rgba(215,154,43,0.42) 29px 31px)" }} />
      <div className="absolute inset-x-0 bottom-0 h-1/4 bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.55)_0_8px,rgba(215,154,43,0.65)_8px_16px)]" />
      <div className="absolute left-4 right-4 top-4 rounded-md bg-white/75 p-2 text-xs font-black uppercase text-ink">{category}</div>
    </div>
  );
}
