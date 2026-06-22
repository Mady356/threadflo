const colorMap: Record<string, string> = {
  "Rani pink": "#B46A4A",
  "Peacock teal": "#3F6F5A",
  "Ivory gold": "#9A7A43",
  "Sindoor red": "#963A2F",
  "Mehendi green": "#3F6F5A",
  "Midnight indigo": "#315746",
  "Lotus mauve": "#776F63"
};

export function TextileVisual({ title, color, category }: { title: string; color: string; category: string }) {
  const base = colorMap[color] ?? "#3F6F5A";
  return (
    <div
      aria-label={title}
      role="img"
      className="absolute inset-0 overflow-hidden bg-surface"
      style={{
        background:
          `linear-gradient(135deg, rgba(247,243,234,0.96), rgba(240,234,221,0.94)),` +
          `linear-gradient(135deg, ${base}, rgba(255,255,255,0.24))`
      }}
    >
      <div className="absolute inset-x-4 top-5 h-px bg-white/80" />
      <div className="absolute bottom-4 left-4 right-4 h-1 rounded-full bg-white/80" />
      <div className="absolute left-4 right-4 top-8 rounded-md bg-white/70 p-2 text-xs font-semibold uppercase text-ink/70">{category}</div>
    </div>
  );
}
