import Link from "next/link";
import type { LucideIcon } from "lucide-react";

export function QuickActionButton({
  children,
  onClick,
  href,
  icon: Icon,
  tone = "dark"
}: {
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  icon?: LucideIcon;
  tone?: "dark" | "light" | "danger" | "success" | "warning"
}) {
  const cls =
    tone === "dark" ? "bg-sage text-white hover:bg-sageDark"
    : tone === "danger" ? "bg-urgent text-white"
    : tone === "success" ? "bg-sage text-white hover:bg-sageDark"
    : tone === "warning" ? "bg-brassSoft text-brass ring-1 ring-brassSoft"
    : "bg-card text-ink ring-1 ring-border";

  if (href) {
    return (
      <Link href={href} className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-full px-3.5 text-sm font-medium shadow-none ${cls}`}>
        {Icon && <Icon size={16}/>}
        <span>{children}</span>
      </Link>
    );
  }

  return (
    <button onClick={onClick} className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-full px-3.5 text-sm font-medium shadow-none ${cls}`}>
      {Icon && <Icon size={16}/>}
      <span>{children}</span>
    </button>
  );
}
