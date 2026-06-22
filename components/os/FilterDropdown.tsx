"use client";

export type FilterDropdownOption<T extends string = string> = {
  value: T;
  label: string;
};

type FilterDropdownProps<T extends string = string> = {
  label: string;
  value: T;
  options: FilterDropdownOption<T>[];
  onChange: (value: T) => void;
  className?: string;
};

export function FilterDropdown<T extends string = string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: FilterDropdownProps<T>) {
  return (
    <label className={`flex min-h-10 items-center gap-3 rounded-xl bg-card px-3 shadow-none ring-1 ring-border/70 ${className}`}>
      <span className="shrink-0 text-xs font-medium uppercase text-muted">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="min-w-0 flex-1 bg-transparent text-sm font-medium text-ink outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
