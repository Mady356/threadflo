"use client";

export function ProfileShell({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-[22px] bg-card p-5 text-ink shadow-canopy ring-1 ring-border md:p-6 ${className}`}>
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
    <section className={`overflow-hidden rounded-2xl bg-paper ring-1 ring-border ${className}`}>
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
      <span className="shrink-0 text-sm font-semibold text-ink">{label}</span>
      {children && <div className="flex min-w-0 flex-1 items-center justify-end gap-2 text-sm text-ink/65">{children}</div>}
      {onMore && (
        <button
          type="button"
          onClick={onMore}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink/40 transition hover:bg-sageSoft hover:text-ink"
          aria-label="More options"
        >
          ···
        </button>
      )}
    </div>
  );
}

export function ProfileModuleDivider() {
  return <div className="mx-4 border-t border-border" />;
}

export function ProfileModuleNote({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pb-4 pt-1 text-xs leading-relaxed text-ink/45">{children}</p>;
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
          <p className="text-sm font-semibold text-ink">{label}</p>
          {status && (
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink/45">
              <span className={`h-1.5 w-1.5 rounded-full ${checked ? "bg-sage" : "bg-border"}`} />
              {status}
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange?.(!checked)}
          className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? "bg-sage" : "bg-surface"}`}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-canopy transition ${checked ? "left-[22px]" : "left-0.5"}`}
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
