export function SoftCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-ink/5 ${className}`}>{children}</section>;
}
