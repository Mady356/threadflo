export function HubHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <div>
        <h2 className="text-2xl font-black text-ink md:text-3xl">{title}</h2>
        <p className="mt-1 max-w-2xl text-sm text-ink/65">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}
