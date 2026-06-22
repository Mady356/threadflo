export function ConfirmChip({ children, selected = true }: { children: React.ReactNode; selected?: boolean }) {
  return <span className={`inline-flex rounded-full px-4 py-2 text-sm font-black ring-1 ${selected ? "bg-sage text-white ring-ink" : "bg-white text-ink/65 ring-border"}`}>{children}</span>;
}
