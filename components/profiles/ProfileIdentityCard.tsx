"use client";

import Link from "next/link";
import { Printer } from "lucide-react";
import { formatHumanLabel } from "@/lib/os-format";

const palette = [
  { blob: "from-[#3F6F5A] via-[#3F6F5A] to-[#F0EADD]", accent: "#211E19" },
  { blob: "from-[#211E19] via-[#9A7A43] to-[#F0EADD]", accent: "#3F6F5A" },
  { blob: "from-[#3F6F5A] via-[#E7F0EA] to-[#F7F3EA]", accent: "#211E19" },
  { blob: "from-[#9A7A43] via-[#F0EADD] to-[#E7F0EA]", accent: "#3F6F5A" },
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
      <article className="overflow-hidden rounded-[20px] bg-card text-ink shadow-canopy ring-1 ring-border">
        <div className="relative h-28 overflow-hidden">
          <div className={`absolute -left-6 -top-10 h-44 w-[130%] rounded-[40%] bg-gradient-to-br ${theme.blob} opacity-95`} />
          {photoUrl ? (
            <img
              src={photoUrl}
              alt=""
              className="absolute bottom-3 right-4 h-16 w-16 rounded-2xl object-cover ring-2 ring-card/90"
            />
          ) : null}
        </div>
        <div className="px-5 pb-5 pt-3">
          <h2 className="font-display text-[1.45rem] font-normal leading-tight tracking-tight text-ink">
            {name.toLowerCase()}
          </h2>
          <p className="mt-1 text-sm font-medium text-ink/55">{subtitle}</p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {status && (
                <span className="rounded-full bg-sageSoft px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-sageDark ring-1 ring-border">
                  {formatHumanLabel(status)}
                </span>
              )}
              {joined && (
                <span className="rounded-full bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink/70 ring-1 ring-border">
                  {joined}
                </span>
              )}
              {badges.map((badge) => (
                <span key={badge} className="rounded-full bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink/70 ring-1 ring-border">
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

      {!compact && printHref && (
        <div className="mt-3 flex items-center justify-center gap-1">
          <Link href={printHref} className="grid h-9 w-9 place-items-center rounded-xl text-muted transition hover:bg-sageSoft hover:text-sageDark" aria-label="Print ID">
            <Printer size={16} />
          </Link>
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
      className="group block overflow-hidden rounded-2xl bg-card text-ink shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/15"
    >
      <div className="relative h-16 overflow-hidden">
        <div className={`absolute -left-4 -top-8 h-28 w-[120%] rounded-[40%] bg-gradient-to-br ${theme.blob} opacity-90 transition group-hover:opacity-100`} />
        {photoUrl && (
          <img src={photoUrl} alt="" className="absolute bottom-1 right-3 h-11 w-11 rounded-xl object-cover ring-2 ring-white/80" />
        )}
      </div>
      <div className="px-4 pb-4 pt-2">
        <p className="truncate font-display text-lg text-ink">{name.toLowerCase()}</p>
        <p className="truncate text-xs font-medium text-ink/50">{subtitle}</p>
        {metric && <p className="mt-2 text-[10px] font-medium uppercase tracking-wide text-ink/40">{metric}</p>}
      </div>
    </Link>
  );
}
