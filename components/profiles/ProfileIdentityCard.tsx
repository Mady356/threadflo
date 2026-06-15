"use client";

import Link from "next/link";
import { Download, Printer, Share2, Shuffle } from "lucide-react";
import { formatHumanLabel } from "@/lib/os-format";

const palette = [
  { blob: "from-[#8B9EC4] via-[#6b7fa8] to-[#3D7A5A]", accent: "#1A1A2E" },
  { blob: "from-[#E6C75A] via-[#c9a84a] to-[#A84444]", accent: "#1A1A2E" },
  { blob: "from-[#3D7A5A] via-[#2d5c44] to-[#8B9EC4]", accent: "#1A1A2E" },
  { blob: "from-[#A84444] via-[#8b3636] to-[#E6C75A]", accent: "#1A1A2E" },
];

function hashName(name: string) {
  return name.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0);
}

export function ProfileIdentityCard({
  name,
  subtitle,
  photoUrl,
  joinedDate,
  entityName,
  status,
  badges = [],
  printHref,
  compact = false,
}: {
  name: string;
  subtitle: string;
  photoUrl?: string | null;
  joinedDate?: string;
  entityName?: string | null;
  status?: string;
  badges?: string[];
  printHref?: string;
  compact?: boolean;
}) {
  const theme = palette[hashName(name) % palette.length];
  const joined = joinedDate
    ? new Date(joinedDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : null;

  return (
    <div className={compact ? "w-full" : "w-full max-w-[280px]"}>
      <article className="overflow-hidden rounded-[22px] bg-[#f4efe6] text-ink shadow-lg ring-1 ring-black/[0.06]">
        <div className="relative h-36 overflow-hidden">
          <div className={`absolute -left-6 -top-10 h-44 w-[130%] rounded-[40%] bg-gradient-to-br ${theme.blob} opacity-95`} />
          <div className="absolute -right-4 top-8 h-24 w-24 rounded-full bg-white/20 blur-2xl" />
          {photoUrl ? (
            <img
              src={photoUrl}
              alt=""
              className="absolute bottom-0 right-4 h-20 w-20 rounded-2xl object-cover ring-2 ring-white/80"
            />
          ) : null}
        </div>
        <div className="px-5 pb-5 pt-3">
          <h2 className="font-display text-[1.65rem] font-normal leading-tight tracking-tight text-ink">
            {name.toLowerCase()}
          </h2>
          <p className="mt-1 text-sm font-medium text-ink/55">{subtitle}</p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {status && (
                <span className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-ink/70">
                  {formatHumanLabel(status)}
                </span>
              )}
              {joined && (
                <span className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-[10px] font-bold text-ink/55">
                  {joined}
                </span>
              )}
              {badges.map((badge) => (
                <span key={badge} className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-[10px] font-bold text-ink/55">
                  {badge}
                </span>
              ))}
            </div>
            {entityName && (
              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-ink/35">{entityName}</p>
            )}
          </div>
        </div>
      </article>

      {!compact && (
        <div className="mt-3 flex items-center justify-center gap-1">
          <button type="button" className="grid h-9 w-9 place-items-center rounded-xl text-white/35 transition hover:bg-white/5 hover:text-white/60" aria-label="Share">
            <Share2 size={16} />
          </button>
          {printHref ? (
            <Link href={printHref} className="grid h-9 w-9 place-items-center rounded-xl text-white/35 transition hover:bg-white/5 hover:text-white/60" aria-label="Print ID">
              <Printer size={16} />
            </Link>
          ) : (
            <button type="button" className="grid h-9 w-9 place-items-center rounded-xl text-white/35 transition hover:bg-white/5 hover:text-white/60" aria-label="Print">
              <Printer size={16} />
            </button>
          )}
          <button type="button" className="grid h-9 w-9 place-items-center rounded-xl text-white/35 transition hover:bg-white/5 hover:text-white/60" aria-label="Download">
            <Download size={16} />
          </button>
          <button type="button" className="grid h-9 w-9 place-items-center rounded-xl text-white/35 transition hover:bg-white/5 hover:text-white/60" aria-label="Shuffle card style">
            <Shuffle size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

export function ProfileMiniCard({
  name,
  subtitle,
  photoUrl,
  href,
  metric,
}: {
  name: string;
  subtitle: string;
  photoUrl?: string | null;
  href: string;
  metric?: string;
}) {
  const theme = palette[hashName(name) % palette.length];

  return (
    <Link
      href={href}
      className="group block overflow-hidden rounded-[20px] bg-[#f4efe6] text-ink ring-1 ring-ink/5 transition hover:-translate-y-0.5 hover:shadow-satva"
    >
      <div className="relative h-20 overflow-hidden">
        <div className={`absolute -left-4 -top-8 h-28 w-[120%] rounded-[40%] bg-gradient-to-br ${theme.blob} opacity-90 transition group-hover:opacity-100`} />
        {photoUrl && (
          <img src={photoUrl} alt="" className="absolute bottom-1 right-3 h-11 w-11 rounded-xl object-cover ring-2 ring-white/80" />
        )}
      </div>
      <div className="px-4 pb-4 pt-2">
        <p className="truncate font-display text-lg text-ink">{name.toLowerCase()}</p>
        <p className="truncate text-xs font-medium text-ink/50">{subtitle}</p>
        {metric && <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-ink/40">{metric}</p>}
      </div>
    </Link>
  );
}
