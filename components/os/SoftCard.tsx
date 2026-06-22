export function SoftCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70 ${className}`}>{children}</section>;
}
