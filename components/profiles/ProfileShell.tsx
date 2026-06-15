"use client";

/** Dark ambient shell — Arc-style profile workspace */
export function ProfileShell({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-[28px] bg-[#16161c] p-5 text-white shadow-[0_24px_80px_rgba(26,26,46,0.18)] md:p-6 ${className}`}>
      {children}
    </div>
  );
}

export function ProfileModule({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`overflow-hidden rounded-2xl bg-[#23232b] ring-1 ring-white/[0.06] ${className}`}>
      {children}
    </section>
  );
}

export function ProfileModuleRow({
  label,
  children,
  onMore,
}: {
  label: string;
  children?: React.ReactNode;
  onMore?: () => void;
}) {
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-3">
      <span className="shrink-0 text-sm font-semibold text-white/90">{label}</span>
      {children && <div className="flex min-w-0 flex-1 items-center justify-end gap-2 text-sm text-white/65">{children}</div>}
      {onMore && (
        <button
          type="button"
          onClick={onMore}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/40 transition hover:bg-white/5 hover:text-white/70"
          aria-label="More options"
        >
          ···
        </button>
      )}
    </div>
  );
}

export function ProfileModuleDivider() {
  return <div className="mx-4 border-t border-white/[0.08]" />;
}

export function ProfileModuleNote({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pb-4 pt-1 text-xs leading-relaxed text-white/40">{children}</p>;
}

export function ProfileToggle({
  checked,
  onChange,
  label,
  status,
  note,
}: {
  checked: boolean;
  onChange?: (value: boolean) => void;
  label: string;
  status?: string;
  note?: string;
}) {
  return (
    <ProfileModule>
      <div className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white/90">{label}</p>
          {status && (
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-white/40">
              <span className={`h-1.5 w-1.5 rounded-full ${checked ? "bg-leaf" : "bg-white/25"}`} />
              {status}
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange?.(!checked)}
          className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? "bg-peacock" : "bg-white/15"}`}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${checked ? "left-[22px]" : "left-0.5"}`}
          />
        </button>
      </div>
      {note && (
        <>
          <ProfileModuleDivider />
          <ProfileModuleNote>{note}</ProfileModuleNote>
        </>
      )}
    </ProfileModule>
  );
}
