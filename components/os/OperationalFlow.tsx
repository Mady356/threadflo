import Link from "next/link";
import { ArrowRight } from "lucide-react";

export function OperationalFlow({ items }: { items: Array<{ label: string; href: string; count: string | number }> }) {
  return (
    <section className="rounded-2xl bg-white p-4 shadow-soft ring-1 ring-border">
      <h3 className="mb-3 font-black">Operational Flow</h3>
      <div className="grid gap-2 md:grid-cols-5">
        {items.map((item, index) => (
          <Link key={item.label} href={item.href} className="rounded-xl bg-sageSoft p-3 transition hover:bg-white hover:shadow-sm hover:ring-1 hover:ring-border">
            <div className="flex items-center justify-between">
              <p className="text-sm font-black text-ink/65">{item.label}</p>
              {index < items.length - 1 && <ArrowRight size={15} className="hidden text-ink/25 md:block" />}
            </div>
            <p className="mt-3 text-3xl font-black text-ink">{item.count}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
